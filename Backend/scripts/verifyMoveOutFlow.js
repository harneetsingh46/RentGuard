import dotenv from "dotenv";
import { fileURLToPath } from "url";
import path from "path";
import mongoose from "mongoose";
import { User } from "../src/models/user.model.js";
import { Property } from "../src/models/property.model.js";
import { Unit } from "../src/models/unit.model.js";
import { Tenant } from "../src/models/tenant.model.js";
import { RentalRequest } from "../src/models/rentalRequest.model.js";
import { approveMoveOutRequest } from "../src/controllers/tenant.controller.js";
import { acceptApprovedRentalRequest } from "../src/controllers/rentalRequest.controller.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../.env") });

async function verifyMoveOutFlow() {
  await mongoose.connect(process.env.MONGO_URL);
  console.log("Connected to MongoDB.");

  const suffix = Date.now();
  const ownerEmail = `verify_owner_${suffix}@example.com`;
  const tenantEmail = `verify_tenant_${suffix}@example.com`;
  const phone = String(suffix).slice(-10);
  const aadhaar = "88" + phone;

  let owner, propertyA, unitA, propertyB, unitB, initialTenant, freshActiveTenant;

  try {
    // 1. Create Owner
    owner = await User.create({
      username: `Owner_${suffix}`,
      email: ownerEmail,
      phone: `91${phone}`,
      role: "owner",
      isActive: true,
      verificationStatus: "approved",
      aadhaarNumber: "11" + phone,
      panNumber: "ABCDE" + String(suffix).slice(-4) + "F",
    });

    // 2. Create Property A and Unit A-101
    propertyA = await Property.create({
      owner: owner._id,
      propertyName: `Property A ${suffix}`,
      address: "100 A Street",
      propertyType: "Apartment",
    });

    unitA = await Unit.create({
      property: propertyA._id,
      unitName: "A-101",
      unitType: "residential",
      rent: 12000,
      status: "occupied",
    });

    // 3. Create Property B and Unit B-202 (available for new tenancy)
    propertyB = await Property.create({
      owner: owner._id,
      propertyName: `Property B ${suffix}`,
      address: "200 B Street",
      propertyType: "Apartment",
    });

    unitB = await Unit.create({
      property: propertyB._id,
      unitName: "B-202",
      unitType: "residential",
      rent: 15000,
      status: "available",
    });

    // 4. Create Active Tenant assigned to Unit A-101
    initialTenant = await Tenant.create({
      owner: owner._id,
      property: propertyA._id,
      unit: unitA._id,
      fullName: `Tenant ${suffix}`,
      email: tenantEmail,
      phone,
      aadhaarNumber: aadhaar,
      isActive: true,
      moveInDate: new Date(),
      moveOutRequest: {
        status: "pending",
        requestedAt: new Date(),
        expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
        requestedMoveOutDate: new Date(),
      },
      tokenVersion: 1,
    });

    console.log("\n--- [Step 1] Initial State ---");
    console.log(`Tenant ID: ${initialTenant._id}, unit: ${initialTenant.unit}, moveOutRequest: ${initialTenant.moveOutRequest.status}`);

    // 5. Owner approves move-out request using approveMoveOutRequest controller
    const req = {
      authRole: "owner",
      user: owner,
      params: {
        propertyId: propertyA._id.toString(),
        tenantId: initialTenant._id.toString(),
      },
    };
    const res = {
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.data = data;
        return this;
      },
    };

    await approveMoveOutRequest(req, res);
    console.log(`\n--- [Step 2] Approve Move-Out Response (${res.statusCode}) ---`);
    console.log(`Message: ${res.data?.message}`);

    // 6. Inspect All Tenant Records for tenantEmail
    const allTenantRecords = await Tenant.find({ email: tenantEmail }).sort({ createdAt: 1 });
    console.log(`\n--- [Step 3] Verification of Tenant Records (${allTenantRecords.length} records found) ---`);

    const inactiveRecords = allTenantRecords.filter((t) => !t.isActive);
    const activeRecords = allTenantRecords.filter((t) => t.isActive);

    console.log(`Inactive records: ${inactiveRecords.length}`);
    for (const t of inactiveRecords) {
      console.log(`  Old Tenant ID: ${t._id}, isActive: ${t.isActive}, moveOutRequest.status: ${t.moveOutRequest?.status}, moveOutDate: ${t.moveOutDate}`);
    }

    console.log(`Active records: ${activeRecords.length}`);
    for (const t of activeRecords) {
      console.log(`  Active Tenant ID: ${t._id}, isActive: ${t.isActive}, owner: ${t.owner}, property: ${t.property}, unit: ${t.unit}, moveOutRequest.status: ${t.moveOutRequest?.status}`);
    }

    // Check Unit A status
    const updatedUnitA = await Unit.findById(unitA._id);
    console.log(`Vacated Unit A-101 status: ${updatedUnitA.status}`);

    if (
      inactiveRecords.length === 1 &&
      activeRecords.length === 1 &&
      activeRecords[0].owner === null &&
      activeRecords[0].property === null &&
      activeRecords[0].unit === null &&
      activeRecords[0].moveOutRequest?.status === "none" &&
      updatedUnitA.status === "available"
    ) {
      console.log("\n>>> PASS: Exactly 1 active record with owner/property/unit = null, and vacated unit is available. <<<");
    } else {
      console.error("\n>>> FAIL: State does not match expected move-out outcome! <<<");
      process.exitCode = 1;
    }

    // 7. Verify Tenant Login & Applying to Another Unit (Unit B-202)
    const freshActiveTenant = activeRecords[0];

    // Create rental request from fresh active tenant for Unit B-202
    const rentalReq = await RentalRequest.create({
      tenant: freshActiveTenant._id,
      owner: owner._id,
      property: propertyB._id,
      unit: unitB._id,
      requestedMoveInDate: new Date(),
      status: "Approved", // Owner approved it
    });

    console.log(`\n--- [Step 4] Rental Request Created & Approved for Unit B-202 (Req ID: ${rentalReq._id}) ---`);

    // Tenant accepts rental offer
    const acceptReq = {
      authRole: "tenant",
      user: freshActiveTenant,
      params: { id: rentalReq._id.toString() },
    };
    const acceptRes = {
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.data = data;
        return this;
      },
    };

    await acceptApprovedRentalRequest(acceptReq, acceptRes);
    console.log(`Accept Rental Offer Response (${acceptRes.statusCode}): ${acceptRes.data?.message}`);

    // Verify tenant now occupies Unit B-202
    const occupiedTenant = await Tenant.findById(freshActiveTenant._id);
    const updatedUnitB = await Unit.findById(unitB._id);

    console.log(`Tenant New Unit: ${occupiedTenant.unit} (expected ${unitB._id})`);
    console.log(`Tenant New Owner: ${occupiedTenant.owner} (expected ${owner._id})`);
    console.log(`Unit B-202 Status: ${updatedUnitB.status} (expected occupied)`);

    if (
      occupiedTenant.unit?.toString() === unitB._id.toString() &&
      occupiedTenant.owner?.toString() === owner._id.toString() &&
      updatedUnitB.status === "occupied"
    ) {
      console.log("\n>>> PASS: Tenant successfully rented another unit! Full lifecycle verified. <<<");
    } else {
      console.error("\n>>> FAIL: Rental of new unit did not complete as expected. <<<");
      process.exitCode = 1;
    }

  } catch (err) {
    console.error("Verification failed with error:", err);
    process.exitCode = 1;
  } finally {
    // Cleanup
    console.log("\nCleaning up test records...");
    await Tenant.deleteMany({ email: tenantEmail });
    if (unitA) await Unit.findByIdAndDelete(unitA._id);
    if (unitB) await Unit.findByIdAndDelete(unitB._id);
    if (propertyA) await Property.findByIdAndDelete(propertyA._id);
    if (propertyB) await Property.findByIdAndDelete(propertyB._id);
    if (owner) await User.findByIdAndDelete(owner._id);
    await RentalRequest.deleteMany({ tenant: { $in: [initialTenant?._id, freshActiveTenant?._id] } });
    console.log("Cleanup complete.");
    await mongoose.disconnect();
  }
}

verifyMoveOutFlow();
