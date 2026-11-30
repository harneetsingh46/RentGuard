import "dotenv/config";
import mongoose from "mongoose";
import { Tenant } from "../src/models/tenant.model.js";
import { createFreshTenantAfterMoveOut } from "../src/utils/moveOut.js";

const restoreMovedOutTenants = async () => {
  const isDryRun = process.env.DRY_RUN !== "false";

  try {
    if (!process.env.MONGO_URL) {
      throw new Error("MONGO_URL is missing from Backend/.env");
    }

    await mongoose.connect(process.env.MONGO_URL);
    console.log(
      `Connected to MongoDB. Mode: ${
        isDryRun
          ? "DRY RUN (pass DRY_RUN=false to apply changes)"
          : "LIVE EXECUTION"
      }`
    );

    const inactiveMovedOutTenants = await Tenant.find({
      isActive: false,
      $or: [
        { moveOutDate: { $ne: null } },
        { "moveOutRequest.status": "approved" },
      ],
    }).sort({ moveOutDate: -1, updatedAt: -1 });

    console.log(
      `Found ${inactiveMovedOutTenants.length} inactive moved-out tenant records.`
    );

    const processedEmails = new Set();
    let candidatesCount = 0;
    let restoredCount = 0;
    let skippedExistingActive = 0;

    for (const inactiveTenant of inactiveMovedOutTenants) {
      const email = inactiveTenant.email?.toLowerCase().trim();
      if (!email) continue;

      if (processedEmails.has(email)) {
        continue;
      }
      processedEmails.add(email);

      const activeTenant = await Tenant.findOne({
        email,
        isActive: true,
      });

      if (activeTenant) {
        skippedExistingActive++;
        continue;
      }

      candidatesCount++;

      if (isDryRun) {
        console.log(
          `[DRY_RUN] Would restore fresh tenant for email: "${email}", name: "${inactiveTenant.fullName}", original tenant ID: ${inactiveTenant._id}`
        );
      } else {
        const fresh = await createFreshTenantAfterMoveOut(inactiveTenant);
        restoredCount++;
        console.log(
          `[RESTORED] Created fresh tenant ID: ${fresh._id} for email: "${email}", name: "${fresh.fullName}"`
        );
      }
    }

    console.log("\n--- Summary ---");
    console.log(
      `Inactive moved-out records scanned: ${inactiveMovedOutTenants.length}`
    );
    console.log(`Unique emails processed: ${processedEmails.size}`);
    console.log(`Already have active tenant: ${skippedExistingActive}`);
    console.log(`Eligible without active tenant: ${candidatesCount}`);
    if (isDryRun) {
      console.log(
        `[DRY_RUN] 0 documents modified. Run with DRY_RUN=false to create the ${candidatesCount} tenant accounts.`
      );
    } else {
      console.log(
        `[LIVE] Successfully created ${restoredCount} fresh tenant accounts.`
      );
    }
  } catch (error) {
    console.error("Restoring moved-out tenants failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

restoreMovedOutTenants();
