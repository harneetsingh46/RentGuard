import { Tenant } from "../models/tenant.model.js";
import { RentalRequest } from "../models/rentalRequest.model.js";

/**
 * Expires a pending move-out request if its 48-hour validity has elapsed,
 * and cancels any pending/approved rental applications for this tenant.
 *
 * @param {string|mongoose.Types.ObjectId} tenantId
 * @param {mongoose.ClientSession|null} [session=null]
 * @returns {Promise<Document|null>}
 */
export const expireStaleMoveOut = async (tenantId, session = null) => {
  if (!tenantId) return null;

  const now = new Date();
  const query = {
    _id: tenantId,
    "moveOutRequest.status": "pending",
    "moveOutRequest.expiresAt": { $lte: now },
  };

  const update = {
    $set: {
      "moveOutRequest.status": "expired",
      "moveOutRequest.reviewedAt": now,
    },
  };

  const options = { new: true };
  if (session) options.session = session;

  const tenant = await Tenant.findOneAndUpdate(query, update, options);

  if (tenant) {
    const rrQuery = {
      tenant: tenantId,
      status: { $in: ["Pending", "Approved"] },
    };
    const rrUpdate = {
      $set: {
        status: "Cancelled",
        rejectionReason: "Your move-out request expired.",
      },
    };

    if (session) {
      await RentalRequest.updateMany(rrQuery, rrUpdate, { session });
    } else {
      await RentalRequest.updateMany(rrQuery, rrUpdate);
    }
  }

  return tenant;
};

const sanitizeActiveTenantRecord = async (tenant, session = null) => {
  if (!tenant) return tenant;

  const hasTenancyDetails =
    tenant.owner !== null ||
    tenant.property !== null ||
    tenant.unit !== null ||
    tenant.moveInDate !== null ||
    tenant.moveOutDate !== null ||
    tenant.moveOutRequest?.status !== "none";

  if (hasTenancyDetails) {
    tenant.owner = null;
    tenant.property = null;
    tenant.unit = null;
    tenant.moveInDate = null;
    tenant.moveOutDate = null;
    if (!tenant.moveOutRequest) {
      tenant.moveOutRequest = {};
    }
    tenant.moveOutRequest.status = "none";
    tenant.moveOutRequest.requestedAt = null;
    tenant.moveOutRequest.expiresAt = null;
    tenant.moveOutRequest.requestedMoveOutDate = null;
    tenant.moveOutRequest.reviewedAt = null;
    tenant.moveOutRequest.rejectionReason = "";

    const saveOptions = session ? { session } : {};
    await tenant.save(saveOptions);
  }

  return tenant;
};

/**
 * Creates a fresh blank active Tenant account for a moved-out tenant,
 * or reuses an existing active tenant record if one already exists
 * for the same email, phone, or aadhaarNumber.
 *
 * @param {Document|Object} oldTenant
 * @param {mongoose.ClientSession|null} [session=null]
 * @returns {Promise<Document>}
 */
export const createFreshTenantAfterMoveOut = async (oldTenant, session = null) => {
  if (!oldTenant) {
    throw new Error("oldTenant is required to create a fresh tenant account.");
  }

  const normalizedEmail = oldTenant.email?.toLowerCase().trim();
  const phone = oldTenant.phone?.trim();
  const aadhaarNumber = oldTenant.aadhaarNumber?.trim();

  const orConditions = [];
  if (normalizedEmail) orConditions.push({ email: normalizedEmail });
  if (phone) orConditions.push({ phone });
  if (aadhaarNumber) orConditions.push({ aadhaarNumber });

  if (orConditions.length > 0) {
    const existingActiveQuery = Tenant.findOne({
      isActive: true,
      $or: orConditions,
    });
    if (session) existingActiveQuery.session(session);
    const existingActive = await existingActiveQuery;

    if (existingActive) {
      return await sanitizeActiveTenantRecord(existingActive, session);
    }
  }

  const freshData = {
    fullName: oldTenant.fullName,
    email: normalizedEmail,
    phone,
    aadhaarNumber,
    address: oldTenant.address || "",
    profilePicture: oldTenant.profilePicture || "",
    profilePicturePublicId: oldTenant.profilePicturePublicId || "",
    isActive: true,
    owner: null,
    property: null,
    unit: null,
    moveInDate: null,
    moveOutDate: null,
    moveOutRequest: {
      status: "none",
      requestedAt: null,
      expiresAt: null,
      requestedMoveOutDate: null,
      reviewedAt: null,
      rejectionReason: "",
    },
    tokenVersion: 0,
    contactVerified: Boolean(oldTenant.contactVerified),
  };

  try {
    const createOptions = session ? { session } : {};
    const [freshTenant] = await Tenant.create([freshData], createOptions);
    return freshTenant;
  } catch (error) {
    if (error.code === 11000 && orConditions.length > 0) {
      const fallbackQuery = Tenant.findOne({
        isActive: true,
        $or: orConditions,
      });
      if (session) fallbackQuery.session(session);
      const fallback = await fallbackQuery;
      if (fallback) {
        return await sanitizeActiveTenantRecord(fallback, session);
      }
    }
    throw error;
  }
};
