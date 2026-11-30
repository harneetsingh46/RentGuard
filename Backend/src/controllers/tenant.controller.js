import mongoose from "mongoose";
import { Property } from "../models/property.model.js";
import { Tenant } from "../models/tenant.model.js";
import { Unit } from "../models/unit.model.js";
import { Bill } from "../models/bill.model.js";
import { RentalRequest } from "../models/rentalRequest.model.js";
import uploadToCloudinary from "../utils/uploadToCloudinary.js";
import cloudinary from "../config/cloudinary.js";
import {
  sendTenancyNotificationEmails,
  sendSignupEmails,
} from "../utils/email.js";
import { expireStaleMoveOut, createFreshTenantAfterMoveOut } from "../utils/moveOut.js";

// HELPERS

// Verify that owner owns the property
const getOwnedProperty = (propertyId, ownerId) =>
  Property.findOne({
    _id: propertyId,
    owner: ownerId,
  });

// Mask Aadhaar number before sending API responses
const maskAadhaar = (aadhaarNumber) => {
  if (!aadhaarNumber) return "";

  const value = String(aadhaarNumber);

  return `XXXX-XXXX-${value.slice(-4)}`;
};

// Return tenant data without exposing full Aadhaar
const safeTenantData = (tenant) => {
  const data = tenant.toObject ? tenant.toObject() : { ...tenant };

  if (data.aadhaarNumber) {
    data.aadhaarNumber = maskAadhaar(data.aadhaarNumber);
  }

  return data;
};

// SELF-REGISTER TENANT
export const registerSelfTenant = async (req, res) => {
  try {
    const { fullName, email, phone, aadhaarNumber, address } = req.body;

    if (!fullName || !email || !phone || !aadhaarNumber) {
      return res.status(400).json({
        message: "Full name, email, phone, and Aadhaar number are required.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = phone.replace(/\D/g, "").slice(-10);
    const normalizedAadhaar = aadhaarNumber.replace(/\D/g, "");

    // Email validation
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
      return res.status(400).json({
        message: "Please enter a valid email address.",
      });
    }

    // Phone validation (10 digits starting with 6-9)
    if (!/^[6-9]\d{9}$/.test(normalizedPhone)) {
      return res.status(400).json({
        message: "Please enter a valid 10-digit mobile number.",
      });
    }

    // Aadhaar validation (12 digits, does not start with 0 or 1)
    if (!/^[2-9]\d{11}$/.test(normalizedAadhaar)) {
      return res.status(400).json({
        message: "Please enter a valid 12-digit Aadhaar number.",
      });
    }

    // Check if an active tenant already exists with this email, phone or aadhaar
    const existing = await Tenant.findOne({
      isActive: true,
      $or: [
        { email: normalizedEmail },
        { phone: normalizedPhone },
        { aadhaarNumber: normalizedAadhaar },
      ],
    });

    if (existing) {
      return res.status(409).json({
        message:
          "An active tenant account with this email, phone, or Aadhaar already exists.",
      });
    }

    const tenant = await Tenant.create({
      fullName: fullName.trim(),
      email: normalizedEmail,
      phone: normalizedPhone,
      aadhaarNumber: normalizedAadhaar,
      address: (address || "").trim(),
      owner: null,
      property: null,
      unit: null,
      isActive: true,
      tokenVersion: 0,
      contactVerified: false,
    });

    const emailResults = await sendSignupEmails({
      role: "tenant",
      name: tenant.fullName,
      email: tenant.email,
      phone: tenant.phone,
      registeredAt: tenant.createdAt,
    });

    console.log("Tenant signup email results:", emailResults);

    return res.status(201).json({
      message: "Tenant registration successful! Please login with OTP.",
      data: safeTenantData(tenant),
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "An account with these details already exists.",
      });
    }
    console.error("Self register tenant error:", error);
    return res.status(500).json({
      message: error.message || "Failed to register tenant.",
    });
  }
};

// GET AVAILABLE PROPERTIES WITH UNITS FOR TENANTS TO BROWSE
export const getAvailableProperties = async (req, res) => {
  try {
    const availableUnits = await Unit.find({ status: "available" })
      .populate({
        path: "property",
        select: "propertyName address owner",
        populate: {
          path: "owner",
          select: "username",
        },
      })
      .sort({ rent: 1 });

    const propertyMap = new Map();

    for (const unit of availableUnits) {
      if (!unit.property) continue;
      const propId = unit.property._id.toString();

      if (!propertyMap.has(propId)) {
        propertyMap.set(propId, {
          _id: unit.property._id,
          propertyName: unit.property.propertyName,
          address: unit.property.address,
          owner: unit.property.owner
            ? {
                _id: unit.property.owner._id,
                username: unit.property.owner.username,
              }
            : null,
          availableUnits: [],
          availableCount: 0,
        });
      }

      const propertyListing = propertyMap.get(propId);
      const unitImages =
        Array.isArray(unit.images) && unit.images.length > 0
          ? unit.images
          : unit.image?.url
            ? [unit.image]
            : [];

      propertyListing.availableUnits.push({
        _id: unit._id,
        unitName: unit.unitName,
        unitType: unit.unitType,
        rent: unit.rent,
        description: unit.description || "",
        facilities: unit.facilities || [],
        status: unit.status,
        images: unitImages,
        image: unit.image || {
          url: "",
          publicId: "",
        },
      });
      propertyListing.availableCount = propertyListing.availableUnits.length;
    }

    const listing = Array.from(propertyMap.values());

    return res.status(200).json({
      message: "Available properties fetched successfully.",
      data: listing,
    });
  } catch (error) {
    console.error("Get available properties error:", error);
    return res.status(500).json({
      message: "Failed to fetch available properties.",
    });
  }
};

// REGISTER TENANT

export const registerTenant = async (req, res) => {
  let session = null;
  let tenant = null;
  let claimedUnit = null;

  try {
    const { propertyId, unitId } = req.params;
    const { fullName, address, aadhaarNumber, email, phone, moveInDate } = req.body;

    // Only owners can register tenants.
    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can register tenants!",
      });
    }

    // Validate IDs.
    if (
      !mongoose.isValidObjectId(propertyId) ||
      !mongoose.isValidObjectId(unitId)
    ) {
      return res.status(400).json({
        message: "Invalid property or unit ID!",
      });
    }

    // Validate required fields.
    if (
      typeof fullName !== "string" ||
      !aadhaarNumber ||
      typeof email !== "string" ||
      typeof phone !== "string"
    ) {
      return res.status(400).json({
        message: "Please fill in all required fields!",
      });
    }

    // Normalize input.
    const normalizedName = fullName.trim();
    const normalizedAddress = typeof address === "string" ? address.trim() : "";
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = String(phone).replace(/\D/g, "");
    const normalizedAadhaar = String(aadhaarNumber).replace(/\D/g, "");

    // Validate name.
    if (normalizedName.length < 2 || normalizedName.length > 100) {
      return res.status(400).json({
        message: "Full name must be between 2 and 100 characters!",
      });
    }

    // Validate address (optional, but 5-250 characters if provided).
    if (
      normalizedAddress &&
      (normalizedAddress.length < 5 || normalizedAddress.length > 250)
    ) {
      return res.status(400).json({
        message: "Address must be between 5 and 250 characters!",
      });
    }

    // Validate email.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
      return res.status(400).json({
        message: "Invalid email address!",
      });
    }

    // Validate Indian mobile number.
    if (!/^[6-9]\d{9}$/.test(normalizedPhone)) {
      return res.status(400).json({
        message: "Phone number must be a valid 10-digit Indian mobile number!",
      });
    }

    // Validate Aadhaar.
    if (!/^[2-9]\d{11}$/.test(normalizedAadhaar)) {
      return res.status(400).json({
        message: "Aadhaar number must contain 12 valid digits!",
      });
    }

    // Tenant contact details must differ from owner's details.
    if (
      (req.user.email &&
        normalizedEmail === String(req.user.email).trim().toLowerCase()) ||
      (req.user.phone &&
        normalizedPhone === String(req.user.phone).replace(/\D/g, ""))
    ) {
      return res.status(400).json({
        message:
          "Tenant email and phone must be different from the owner's contact details!",
      });
    }

    // Verify property ownership.
    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    // Check email globally and Aadhaar/phone under this owner.
    const [existingEmail, existingOwnerTenant] = await Promise.all([
      Tenant.findOne({
        email: normalizedEmail,
        isActive: true,
      }).select("_id"),

      Tenant.findOne({
        owner: req.user._id,
        isActive: true,
        $or: [{ aadhaarNumber: normalizedAadhaar }, { phone: normalizedPhone }],
      }).select("_id"),
    ]);

    if (existingEmail) {
      return res.status(409).json({
        message:
          "This email already belongs to an active tenancy. The previous tenancy must be moved out before it can be registered again.",
      });
    }

    if (existingOwnerTenant) {
      return res.status(409).json({
        message:
          "An active tenant with this Aadhaar number or phone number already exists under your account!",
      });
    }

    // Start MongoDB transaction.
    session = await mongoose.startSession();

    await session.withTransaction(async () => {
      // Atomically claim the available unit.
      claimedUnit = await Unit.findOneAndUpdate(
        {
          _id: unitId,
          property: propertyId,
          status: "available",
        },
        {
          $set: { status: "occupied" },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      // Unit was not available or does not exist.
      if (!claimedUnit) {
        const unitExists = await Unit.exists({
          _id: unitId,
          property: propertyId,
        }).session(session);

        const error = new Error(
          unitExists
            ? "This unit is no longer available. Please refresh the unit list."
            : "Unit not found in the selected property!",
        );

        error.statusCode = unitExists ? 409 : 404;
        throw error;
      }

      // Create tenant inside the same transaction.
      const [createdTenant] = await Tenant.create(
        [
          {
            owner: req.user._id,
            property: propertyId,
            unit: unitId,

            fullName: normalizedName,
            address: normalizedAddress,
            aadhaarNumber: normalizedAadhaar,
            email: normalizedEmail,
            phone: normalizedPhone,

            isActive: true,
            moveInDate:
              moveInDate && !Number.isNaN(new Date(moveInDate).getTime())
                ? new Date(moveInDate)
                : new Date(),
            moveOutDate: null,

            moveOutRequest: {
              status: "none",
              requestedAt: null,
              expiresAt: null,
              reviewedAt: null,
            },

            tokenVersion: 0,
            contactVerified: false,
          },
        ],
        { session },
      );

      tenant = createdTenant;
    });

    // Transaction committed successfully.
    // Send registration emails after the database commit.
    await sendTenancyNotificationEmails({
      event: "registered",

      tenantEmail: tenant.email,
      tenantName: tenant.fullName,

      ownerEmail: req.user.email,
      ownerName: req.user.fullName || req.user.name || "Property Owner",

      propertyName: property.propertyName,
      propertyAddress: property.address,
      unitName: claimedUnit.unitName,
      rent: claimedUnit.rent,
    });

    // Return successful response.
    return res.status(201).json({
      message: "Tenant registered successfully!",
      data: {
        tenantId: tenant._id,
        fullName: tenant.fullName,
        email: tenant.email,
        phone: tenant.phone,
        property: tenant.property,
        unit: tenant.unit,
        isActive: tenant.isActive,
      },
    });
  } catch (error) {
    // Handle unit availability and validation errors.
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        message: error.message,
      });
    }

    // Handle MongoDB duplicate-key errors.
    if (error.code === 11000) {
      const duplicateField = Object.keys(error.keyPattern || {})[0];

      if (duplicateField === "email") {
        return res.status(409).json({
          message: "This email already belongs to an active tenancy.",
        });
      }

      if (duplicateField === "unit") {
        return res.status(409).json({
          message: "This unit is already assigned to an active tenant.",
        });
      }

      if (duplicateField === "aadhaarNumber") {
        return res.status(409).json({
          message:
            "An active tenant with this Aadhaar number already exists under your account.",
        });
      }

      if (duplicateField === "phone") {
        return res.status(409).json({
          message:
            "An active tenant with this phone number already exists under your account.",
        });
      }

      return res.status(409).json({
        message: "An active tenant with these details already exists.",
      });
    }

    console.error("Register tenant error:", error);

    return res.status(500).json({
      message: "Something went wrong while registering the tenant!",
    });
  } finally {
    // Always close the MongoDB session.
    if (session) {
      await session.endSession();
    }
  }
};

// GET ALL ACTIVE TENANTS OF PROPERTY

export const getAllTenants = async (req, res) => {
  try {
    const { propertyId } = req.params;

    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can access tenants!",
      });
    }

    if (!mongoose.isValidObjectId(propertyId)) {
      return res.status(400).json({
        message: "Invalid property ID!",
      });
    }

    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    const tenants = await Tenant.find({
      property: propertyId,
      owner: req.user._id,
      isActive: true,
    })
      .populate("unit", "unitName unitType rent status")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      message: "Active tenants fetched successfully!",
      data: tenants.map(safeTenantData),
    });
  } catch (error) {
    console.error("Get all tenants error:", error);

    return res.status(500).json({
      message: "Unable to fetch tenants!",
    });
  }
};

// GET ONE TENANT

export const getOneTenant = async (req, res) => {
  try {
    const { tenantId, propertyId } = req.params;

    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can access tenant details!",
      });
    }

    if (
      !mongoose.isValidObjectId(propertyId) ||
      !mongoose.isValidObjectId(tenantId)
    ) {
      return res.status(400).json({
        message: "Invalid property or tenant ID!",
      });
    }

    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    const tenant = await Tenant.findOne({
      _id: tenantId,
      property: propertyId,
      owner: req.user._id,
    }).populate("unit", "unitName unitType rent status");

    if (!tenant) {
      return res.status(404).json({
        message: "Tenant not found!",
      });
    }

    return res.status(200).json({
      message: "Tenant fetched successfully!",
      data: safeTenantData(tenant),
    });
  } catch (error) {
    console.error("Get one tenant error:", error);

    return res.status(500).json({
      message: "Unable to fetch tenant!",
    });
  }
};

// UPDATE TENANT

export const updateTenant = async (req, res) => {
  try {
    const { tenantId, propertyId } = req.params;

    const { fullName, address, aadhaarNumber } = req.body;

    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can update a tenant!",
      });
    }

    if (
      !mongoose.isValidObjectId(propertyId) ||
      !mongoose.isValidObjectId(tenantId)
    ) {
      return res.status(400).json({
        message: "Invalid property or tenant ID!",
      });
    }

    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    const tenant = await Tenant.findOne({
      _id: tenantId,
      property: propertyId,
      owner: req.user._id,
    });

    if (!tenant) {
      return res.status(404).json({
        message: "Tenant not found!",
      });
    }

    if (fullName !== undefined) {
      if (typeof fullName !== "string" || !fullName.trim()) {
        return res.status(400).json({
          message: "Full name cannot be empty!",
        });
      }

      tenant.fullName = fullName.trim();
    }

    if (address !== undefined) {
      if (typeof address !== "string" || !address.trim()) {
        return res.status(400).json({
          message: "Address cannot be empty!",
        });
      }

      tenant.address = address.trim();
    }

    if (aadhaarNumber !== undefined) {
      const normalizedAadhaar = String(aadhaarNumber).trim();

      if (!normalizedAadhaar) {
        return res.status(400).json({
          message: "Aadhaar number cannot be empty!",
        });
      }

      const existingAadhaar = await Tenant.findOne({
        owner: req.user._id,
        aadhaarNumber: normalizedAadhaar,
        isActive: true,
        _id: { $ne: tenantId },
      });

      if (existingAadhaar) {
        return res.status(409).json({
          message: "An active tenant with this Aadhaar already exists!",
        });
      }

      tenant.aadhaarNumber = normalizedAadhaar;
    }

    await tenant.save();

    return res.status(200).json({
      message: "Tenant updated successfully!",
      data: safeTenantData(tenant),
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "An active tenant with these details already exists!",
      });
    }

    console.error("Update tenant error:", error);

    return res.status(500).json({
      message: "Unable to update tenant!",
    });
  }
};

// GET TENANT HISTORY

export const getTenantHistory = async (req, res) => {
  try {
    const { propertyId } = req.params;

    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can access tenant history!",
      });
    }

    if (!mongoose.isValidObjectId(propertyId)) {
      return res.status(400).json({
        message: "Invalid property ID!",
      });
    }

    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    const tenants = await Tenant.find({
      property: propertyId,
      owner: req.user._id,
      isActive: false,
    })
      .populate("unit", "unitName unitType rent status")
      .sort({ moveOutDate: -1 });

    return res.status(200).json({
      message: "Tenant history fetched successfully!",
      data: tenants.map(safeTenantData),
    });
  } catch (error) {
    console.error("Get tenant history error:", error);

    return res.status(500).json({
      message: "Unable to fetch tenant history!",
    });
  }
};

// GET MY PROFILE

export const getMyProfile = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can access this profile!",
      });
    }

    // Tenant JWT ID is the Tenant document ID
    const tenant = await Tenant.findOne({
      _id: req.user._id,
      isActive: true,
    })
      .populate("property")
      .populate("unit");

    if (!tenant) {
      return res.status(404).json({
        message: "Active tenant profile not found!",
      });
    }

    return res.status(200).json({
      message: "Tenant profile fetched successfully!",
      data: safeTenantData(tenant),
    });
  } catch (error) {
    console.error("Get tenant profile error:", error);

    return res.status(500).json({
      message: "Unable to fetch tenant profile!",
    });
  }
};

// UPDATE MY TENANT PROFILE

export const updateMyProfile = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can update their profile!",
      });
    }

    const { fullName, address } = req.body;

    if (fullName === undefined && address === undefined) {
      return res.status(400).json({
        message: "No profile details provided!",
      });
    }

    const tenant = await Tenant.findOne({
      _id: req.user._id,
      isActive: true,
    });

    if (!tenant) {
      return res.status(404).json({
        message: "Active tenant profile not found!",
      });
    }

    if (fullName !== undefined) {
      if (typeof fullName !== "string" || !fullName.trim()) {
        return res.status(400).json({
          message: "Full name cannot be empty!",
        });
      }

      tenant.fullName = fullName.trim();
    }

    if (address !== undefined) {
      if (typeof address !== "string" || !address.trim()) {
        return res.status(400).json({
          message: "Address cannot be empty!",
        });
      }

      tenant.address = address.trim();
    }

    await tenant.save();

    return res.status(200).json({
      message: "Profile updated successfully!",
      data: safeTenantData(tenant),
    });
  } catch (error) {
    console.error("Update my profile error:", error);

    return res.status(500).json({
      message: "Unable to update profile!",
    });
  }
};

// GET TENANT DASHBOARD

export const getTenantDashboard = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can access this dashboard!",
      });
    }

    const tenant = await Tenant.findOne({
      _id: req.user._id,
      isActive: true,
    })
      .populate("property")
      .populate("unit");

    if (!tenant) {
      return res.status(404).json({
        message: "No active tenancy found!",
      });
    }

    return res.status(200).json({
      message: "Tenant dashboard fetched successfully!",
      data: {
        tenant: {
          id: tenant._id,
          fullName: tenant.fullName,
          address: tenant.address,
          email: tenant.email,
          phone: tenant.phone,
          profilePicture: tenant.profilePicture,
        },
        property: tenant.property,
        unit: tenant.unit,
        account: {
          email: tenant.email,
          phone: tenant.phone,
        },
      },
    });
  } catch (error) {
    console.error("Tenant dashboard error:", error);

    return res.status(500).json({
      message: "Failed to load tenant dashboard!",
    });
  }
};

// TENANT LOGOUT

export const tenantLogout = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can logout from this endpoint!",
      });
    }

    return res
      .clearCookie("token", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/",
      })
      .status(200)
      .json({
        message: "Tenant logout successful!",
      });
  } catch (error) {
    console.error("Tenant logout error:", error);

    return res.status(500).json({
      message: "Logout failed!",
    });
  }
};

// --------------------------------------------------
// MOVE OUT TENANT
// --------------------------------------------------

export const moveOutTenant = async (req, res) => {
  let session;

  try {
    const { propertyId, tenantId } = req.params;

    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can move out a tenant!",
      });
    }

    if (
      !mongoose.isValidObjectId(propertyId) ||
      !mongoose.isValidObjectId(tenantId)
    ) {
      return res.status(400).json({
        message: "Invalid property or tenant ID!",
      });
    }

    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    session = await mongoose.startSession();

    let movedOutTenant;
    let updatedUnit;
    let freshTenant;

    await session.withTransaction(async () => {
      const tenant = await Tenant.findOne({
        _id: tenantId,
        property: propertyId,
        owner: req.user._id,
        isActive: true,
      }).session(session);

      if (!tenant) {
        const error = new Error("Active tenant not found!");
        error.statusCode = 404;
        throw error;
      }

      const unit = await Unit.findOne({
        _id: tenant.unit,
        property: propertyId,
      }).session(session);

      if (!unit) {
        const error = new Error("Tenant's unit not found!");
        error.statusCode = 404;
        throw error;
      }

      // End tenancy and invalidate existing tenant sessions
      tenant.isActive = false;
      tenant.moveOutDate = new Date();
      tenant.tokenVersion += 1;
      if (tenant.moveOutRequest) {
        tenant.moveOutRequest.status = "approved";
        tenant.moveOutRequest.reviewedAt = new Date();
      }

      // Make unit available
      unit.status = "available";

      await tenant.save({ session });
      await unit.save({ session });

      freshTenant = await createFreshTenantAfterMoveOut(tenant, session);

      await RentalRequest.updateMany(
        {
          tenant: tenant._id,
          status: { $in: ["Pending", "Approved"] },
        },
        {
          $set: {
            tenant: freshTenant._id,
          },
        },
        { session },
      );

      movedOutTenant = tenant;
      updatedUnit = unit;
    });

    return res.status(200).json({
      message: "Tenant moved out successfully!",
      data: {
        tenant: safeTenantData(movedOutTenant),
        unit: updatedUnit,
        freshTenant: safeTenantData(freshTenant),
      },
    });
  } catch (error) {
    console.error("Move out tenant error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        message: error.message,
      });
    }

    return res.status(500).json({
      message: "Unable to move out tenant!",
    });
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};

// UPLOAD TENANT PROFILE PICTURE

export const uploadProfilePicture = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can upload a profile picture!",
      });
    }

    if (!req.file) {
      return res.status(400).json({
        message: "Please select an image to upload!",
      });
    }

    const tenant = await Tenant.findOne({
      _id: req.user._id,
      isActive: true,
    });

    if (!tenant) {
      return res.status(404).json({
        message: "Active tenant profile not found!",
      });
    }

    const result = await uploadToCloudinary(req.file.buffer, {
      folder: "rentguard/tenant-profiles",
      resourceType: "image",
    });

    // Delete previous image
    if (tenant.profilePicturePublicId) {
      try {
        await cloudinary.uploader.destroy(tenant.profilePicturePublicId, {
          resource_type: "image",
        });
      } catch (error) {
        console.error("Could not delete previous profile picture:", error);
      }
    }

    tenant.profilePicture = result.secure_url;
    tenant.profilePicturePublicId = result.public_id;

    await tenant.save();

    return res.status(200).json({
      message: "Profile picture uploaded successfully!",
      data: {
        profilePicture: tenant.profilePicture,
      },
    });
  } catch (error) {
    console.error("Profile picture upload error:", error);

    return res.status(500).json({
      message: "Failed to upload profile picture!",
    });
  }
};

// TENANT: CREATE MOVE-OUT REQUEST

export const createMoveOutRequest = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can request move-out!",
      });
    }

    const { moveOutDate } = req.body;
    if (!moveOutDate) {
      return res.status(400).json({
        message: "Move-out date is required.",
      });
    }

    const parsedMoveOutDate = new Date(moveOutDate);
    if (Number.isNaN(parsedMoveOutDate.getTime())) {
      return res.status(400).json({
        message: "Please provide a valid move-out date.",
      });
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    if (parsedMoveOutDate < startOfToday) {
      return res.status(400).json({
        message: "Move-out date cannot be in the past.",
      });
    }

    const maxDate = new Date();
    maxDate.setFullYear(maxDate.getFullYear() + 1);
    if (parsedMoveOutDate > maxDate) {
      return res.status(400).json({
        message: "Move-out date cannot be more than 12 months ahead.",
      });
    }

    await expireStaleMoveOut(req.user._id);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 48 * 60 * 60 * 1000);

    // Allow a new request if the previous request was:
    // none, expired, or rejected.
    const tenant = await Tenant.findOneAndUpdate(
      {
        _id: req.user._id,
        isActive: true,
        $or: [
          {
            "moveOutRequest.status": {
              $in: ["none", "expired", "rejected"],
            },
          },
          {
            "moveOutRequest.status": { $exists: false },
          },
        ],
      },
      {
        $set: {
          "moveOutRequest.requestedAt": now,
          "moveOutRequest.expiresAt": expiresAt,
          "moveOutRequest.requestedMoveOutDate": parsedMoveOutDate,
          "moveOutRequest.status": "pending",
          "moveOutRequest.reviewedAt": null,
        },
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!tenant) {
      const activeTenant = await Tenant.findOne({
        _id: req.user._id,
        isActive: true,
      });

      if (!activeTenant) {
        return res.status(404).json({
          message: "Active tenancy not found!",
        });
      }

      if (activeTenant.moveOutRequest?.status === "pending") {
        return res.status(400).json({
          message: "You already have a pending move-out request.",
        });
      }

      if (activeTenant.moveOutRequest?.status === "approved") {
        return res.status(400).json({
          message: "Your move-out request has already been approved.",
        });
      }

      return res.status(400).json({
        message:
          "Unable to create a new move-out request. Please refresh and try again.",
      });
    }

    await tenant.populate([
      { path: "owner", select: "fullName name email" },
      { path: "property", select: "propertyName address" },
      { path: "unit", select: "unitName rent" },
    ]);

    await sendTenancyNotificationEmails({
      event: "requested",

      tenantEmail: tenant.email,
      tenantName: tenant.fullName,

      ownerEmail: tenant.owner?.email,
      ownerName:
        tenant.owner?.fullName || tenant.owner?.name || "Property Owner",

      propertyName: tenant.property?.propertyName,
      propertyAddress: tenant.property?.address,
      unitName: tenant.unit?.unitName,

      requestedAt: tenant.moveOutRequest.requestedAt,
      requestedMoveOutDate: tenant.moveOutRequest.requestedMoveOutDate,
      expiresAt: tenant.moveOutRequest.expiresAt,
    });

    return res.status(201).json({
      message: "Move-out request submitted successfully!",
      data: {
        status: tenant.moveOutRequest.status,
        requestedAt: tenant.moveOutRequest.requestedAt,
        requestedMoveOutDate: tenant.moveOutRequest.requestedMoveOutDate,
        expiresAt: tenant.moveOutRequest.expiresAt,
      },
    });
  } catch (error) {
    console.error("Create move-out request error:", error);

    return res.status(500).json({
      message: "Unable to submit move-out request!",
    });
  }
};

// TENANT: GET MY MOVE-OUT REQUEST

export const getMyMoveOutRequest = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can access this request!",
      });
    }

    await expireStaleMoveOut(req.user._id);

    const tenant = await Tenant.findById(req.user._id).select(
      "isActive moveOutRequest moveInDate moveOutDate",
    );

    if (!tenant) {
      return res.status(404).json({
        message: "Tenant record not found!",
      });
    }

    return res.status(200).json({
      message: "Move-out request fetched successfully!",
      data: {
        isActive: tenant.isActive,
        moveInDate: tenant.moveInDate,
        moveOutDate: tenant.moveOutDate,
        moveOutRequest: tenant.moveOutRequest,
      },
    });
  } catch (error) {
    console.error("Get move-out request error:", error);

    return res.status(500).json({
      message: "Unable to fetch move-out request!",
    });
  }
};

// OWNER: GET MOVE-OUT REQUESTS FOR A PROPERTY

export const getPropertyMoveOutRequests = async (req, res) => {
  try {
    const { propertyId } = req.params;

    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can access move-out requests!",
      });
    }

    if (!mongoose.isValidObjectId(propertyId)) {
      return res.status(400).json({
        message: "Invalid property ID!",
      });
    }

    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    const now = new Date();

    // Expire requests that have passed their 48-hour validity.
    await Tenant.updateMany(
      {
        owner: req.user._id,
        property: propertyId,
        isActive: true,
        "moveOutRequest.status": "pending",
        "moveOutRequest.expiresAt": { $lte: now },
      },
      {
        $set: {
          "moveOutRequest.status": "expired",
        },
      },
    );

    const tenants = await Tenant.find({
      owner: req.user._id,
      property: propertyId,
      isActive: true,
      "moveOutRequest.status": "pending",
      "moveOutRequest.expiresAt": { $gt: now },
    })
      .select("fullName email phone unit moveInDate moveOutRequest")
      .populate("unit", "unitName unitType rent");

    return res.status(200).json({
      message: "Move-out requests fetched successfully!",
      data: tenants,
    });
  } catch (error) {
    console.error("Get property move-out requests error:", error);

    return res.status(500).json({
      message: "Unable to fetch move-out requests!",
    });
  }
};

// OWNER: APPROVE MOVE-OUT REQUEST

export const approveMoveOutRequest = async (req, res) => {
  let session;

  try {
    const { propertyId, tenantId } = req.params;

    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can approve move-out requests!",
      });
    }

    if (
      !mongoose.isValidObjectId(propertyId) ||
      !mongoose.isValidObjectId(tenantId)
    ) {
      return res.status(400).json({
        message: "Invalid property or tenant ID!",
      });
    }

    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    await expireStaleMoveOut(tenantId);

    const now = new Date();

    session = await mongoose.startSession();

    let approvedTenant;

    await session.withTransaction(async () => {
      const tenant = await Tenant.findOne({
        _id: tenantId,
        owner: req.user._id,
        property: propertyId,
        isActive: true,
        "moveOutRequest.status": "pending",
        "moveOutRequest.expiresAt": { $gt: now },
      }).session(session);

      if (!tenant) {
        const error = new Error(
          "Move-out request is not pending or has expired.",
        );
        error.statusCode = 400;
        throw error;
      }

      // Unpaid and reserved bills both prevent move-out approval.
      const unpaidBills = await Bill.find({
        tenant: tenant._id,
        paymentStatus: { $ne: "paid" },
      })
        .select("_id billName amount paymentStatus dueDate")
        .session(session);

      if (unpaidBills.length > 0) {
        const error = new Error(
          "Move-out request rejected because the tenant has unpaid or pending bills.",
        );

        error.code = "MOVE_OUT_UNPAID_BILLS";
        error.unpaidBills = unpaidBills;

        throw error;
      }

      const unit = await Unit.findOne({
        _id: tenant.unit,
        property: propertyId,
      }).session(session);

      if (!unit) {
        const error = new Error("Tenant's unit was not found.");
        error.statusCode = 404;
        throw error;
      }

      // End tenancy and invalidate existing tenant sessions.
      tenant.isActive = false;
      tenant.moveOutDate = new Date();
      tenant.tokenVersion += 1;

      tenant.moveOutRequest.status = "approved";
      tenant.moveOutRequest.reviewedAt = new Date();

      unit.status = "available";

      await tenant.save({ session });
      await unit.save({ session });

      const freshTenant = await createFreshTenantAfterMoveOut(tenant, session);

      await RentalRequest.updateMany(
        {
          tenant: tenant._id,
          status: { $in: ["Pending", "Approved"] },
        },
        {
          $set: {
            tenant: freshTenant._id,
          },
        },
        { session },
      );

      approvedTenant = tenant;
    });

    await approvedTenant.populate([
      { path: "owner", select: "fullName name email" },
      { path: "property", select: "propertyName address" },
      { path: "unit", select: "unitName rent" },
    ]);

    await sendTenancyNotificationEmails({
      event: "approved",

      tenantEmail: approvedTenant.email,
      tenantName: approvedTenant.fullName,

      ownerEmail: approvedTenant.owner?.email,
      ownerName:
        approvedTenant.owner?.fullName ||
        approvedTenant.owner?.name ||
        "Property Owner",

      propertyName: approvedTenant.property?.propertyName,
      propertyAddress: approvedTenant.property?.address,
      unitName: approvedTenant.unit?.unitName,

      requestedAt: approvedTenant.moveOutRequest.requestedAt,
      reviewedAt: approvedTenant.moveOutRequest.reviewedAt,
    });

    return res.status(200).json({
      message: "Move-out request approved. Tenant has been moved out.",
      data: {
        tenant: safeTenantData(approvedTenant),
      },
    });
  } catch (error) {
    console.error("Approve move-out request error:", error);

    // Reject outside the transaction so the status change is saved.
    if (error.code === "MOVE_OUT_UNPAID_BILLS") {
      try {
        const rejection = await Tenant.updateOne(
          {
            _id: req.params.tenantId,
            owner: req.user._id,
            property: req.params.propertyId,
            isActive: true,
            "moveOutRequest.status": "pending",
          },
          {
            $set: {
              "moveOutRequest.status": "rejected",
              "moveOutRequest.reviewedAt": new Date(),
            },
          },
          { runValidators: true },
        );

        if (rejection.modifiedCount === 0) {
          return res.status(409).json({
            message: "Request is no longer pending. Please refresh.",
          });
        }

        const rejectedTenant = await Tenant.findOne({
          _id: req.params.tenantId,
          owner: req.user._id,
          property: req.params.propertyId,
        })
          .populate("owner", "fullName name email")
          .populate("property", "propertyName address")
          .populate("unit", "unitName rent");

        if (rejectedTenant) {
          await sendTenancyNotificationEmails({
            event: "rejected",

            tenantEmail: rejectedTenant.email,
            tenantName: rejectedTenant.fullName,

            ownerEmail: rejectedTenant.owner?.email,
            ownerName:
              rejectedTenant.owner?.fullName ||
              rejectedTenant.owner?.name ||
              "Property Owner",

            propertyName: rejectedTenant.property?.propertyName,
            propertyAddress: rejectedTenant.property?.address,
            unitName: rejectedTenant.unit?.unitName,

            requestedAt: rejectedTenant.moveOutRequest.requestedAt,
            reviewedAt: rejectedTenant.moveOutRequest.reviewedAt,

            bills: error.unpaidBills || [],
          });
        }

        return res.status(409).json({
          message:
            "Move-out request rejected. The tenant has unpaid or pending bills. The tenant remains active and the unit remains occupied.",
          code: "MOVE_OUT_UNPAID_BILLS",
          unpaidBills: error.unpaidBills,
        });
      } catch (rejectionError) {
        console.error("Reject move-out request error:", rejectionError);

        return res.status(500).json({
          message: "Unable to update the move-out request status.",
        });
      }
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        message: error.message,
      });
    }

    return res.status(500).json({
      message: "Unable to approve move-out request!",
    });
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};

// OWNER: REJECT MOVE-OUT REQUEST
export const rejectMoveOutRequest = async (req, res) => {
  let session;

  try {
    const { propertyId, tenantId } = req.params;
    const { reason } = req.body;

    if (req.authRole !== "owner") {
      return res.status(403).json({
        message: "Only owners can reject move-out requests!",
      });
    }

    if (
      !mongoose.isValidObjectId(propertyId) ||
      !mongoose.isValidObjectId(tenantId)
    ) {
      return res.status(400).json({
        message: "Invalid property or tenant ID!",
      });
    }

    const property = await getOwnedProperty(propertyId, req.user._id);

    if (!property) {
      return res.status(404).json({
        message: "Property not found or access denied!",
      });
    }

    if (
      reason !== undefined &&
      typeof reason === "string" &&
      reason.trim().length > 300
    ) {
      return res.status(400).json({
        message: "Reason cannot exceed 300 characters.",
      });
    }

    const sanitizedReason = typeof reason === "string" ? reason.trim() : "";
    await expireStaleMoveOut(tenantId);

    const now = new Date();

    session = await mongoose.startSession();
    let rejectedTenant;

    await session.withTransaction(async () => {
      const tenant = await Tenant.findOne({
        _id: tenantId,
        owner: req.user._id,
        property: propertyId,
        isActive: true,
        "moveOutRequest.status": "pending",
        "moveOutRequest.expiresAt": { $gt: now },
      }).session(session);

      if (!tenant) {
        const error = new Error(
          "Move-out request is not pending or has expired.",
        );
        error.statusCode = 400;
        throw error;
      }

      tenant.moveOutRequest.status = "rejected";
      tenant.moveOutRequest.reviewedAt = new Date();
      tenant.moveOutRequest.rejectionReason = sanitizedReason;

      await tenant.save({ session });

      await RentalRequest.updateMany(
        {
          tenant: tenant._id,
          status: { $in: ["Pending", "Approved"] },
        },
        {
          $set: {
            status: "Cancelled",
            rejectionReason: "Your move-out request was rejected.",
          },
        },
        { session },
      );

      rejectedTenant = tenant;
    });

    await rejectedTenant.populate([
      { path: "owner", select: "fullName name email" },
      { path: "property", select: "propertyName address" },
      { path: "unit", select: "unitName rent" },
    ]);

    try {
      await sendTenancyNotificationEmails({
        event: "rejected",
        tenantEmail: rejectedTenant.email,
        tenantName: rejectedTenant.fullName,
        ownerEmail: rejectedTenant.owner?.email,
        ownerName:
          rejectedTenant.owner?.fullName ||
          rejectedTenant.owner?.name ||
          "Property Owner",
        propertyName: rejectedTenant.property?.propertyName,
        propertyAddress: rejectedTenant.property?.address,
        unitName: rejectedTenant.unit?.unitName,
        requestedAt: rejectedTenant.moveOutRequest.requestedAt,
        reviewedAt: rejectedTenant.moveOutRequest.reviewedAt,
        reason: sanitizedReason,
      });
    } catch (emailErr) {
      console.error("Move-out rejection email failed:", emailErr);
    }

    return res.status(200).json({
      message: "Move-out request rejected.",
      data: {
        tenant: safeTenantData(rejectedTenant),
      },
    });
  } catch (error) {
    console.error("Reject move-out request error:", error);

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        message: error.message,
      });
    }

    return res.status(500).json({
      message: "Unable to reject move-out request!",
    });
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};
