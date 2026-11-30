import mongoose from "mongoose";
import { Readable } from "node:stream";

import { Property } from "../models/property.model.js";
import { PropertyDocument } from "../models/propertyDocument.model.js";
import { Tenant } from "../models/tenant.model.js";
import uploadToCloudinary from "../utils/uploadToCloudinary.js";
import cloudinary from "../config/cloudinary.js";

const ALLOWED_DOCUMENT_TYPES = ["agreement", "ownership", "tax", "other"];

const MIME_TO_FORMAT = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const isValidObjectId = (id) =>
  typeof id === "string" &&
  /^[a-fA-F0-9]{24}$/.test(id) &&
  mongoose.Types.ObjectId.isValid(id);

const sendError = (res, error, fallbackMessage) => {
  console.error(fallbackMessage, error);

  return res.status(error.status || 500).json({
    message: error.status && error.message ? error.message : fallbackMessage,
  });
};

const createHttpError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

/**
 * Upload a document to Cloudinary and save its metadata in MongoDB.
 *
 * Owners can create property-level documents.
 * Tenants can create documents associated with their own tenancy.
 */
const uploadDocumentFile = async (req, { propertyId, tenantId = null }) => {
  const { documentName, documentType = "other" } = req.body;

  if (typeof documentName !== "string" || !documentName.trim()) {
    throw createHttpError(400, "Document name is required.");
  }

  if (documentName.trim().length > 100) {
    throw createHttpError(400, "Document name cannot exceed 100 characters.");
  }

  if (!req.file) {
    throw createHttpError(400, "Please select a document to upload.");
  }

  if (!ALLOWED_DOCUMENT_TYPES.includes(documentType)) {
    throw createHttpError(400, "Invalid document type.");
  }

  const fileFormat = MIME_TO_FORMAT[req.file.mimetype];

  if (!fileFormat) {
    throw createHttpError(
      400,
      "Only PDF, JPG, PNG, and WebP files are allowed.",
    );
  }

  const resourceType = fileFormat === "pdf" ? "raw" : "image";

  const uploadedFile = await uploadToCloudinary(req.file.buffer, {
    folder: "rentguard/property-documents",
    resourceType,
    type: "authenticated",
  });

  const uploadedByModel = req.authRole === "tenant" ? "Tenant" : "User";

  try {
    const document = await PropertyDocument.create({
      property: propertyId,
      tenant: tenantId,
      uploadedBy: req.user._id,
      uploadedByModel,
      documentName: documentName.trim(),
      documentType,
      fileUrl: uploadedFile.secure_url,
      cloudinaryPublicId: uploadedFile.public_id,
      originalFileName: req.file.originalname,
      fileFormat,
    });

    return document;
  } catch (error) {
    // Avoid leaving an orphaned Cloudinary file if MongoDB fails.
    try {
      await cloudinary.uploader.destroy(uploadedFile.public_id, {
        resource_type: resourceType,
        type: "authenticated",
        invalidate: true,
      });
    } catch (cleanupError) {
      console.error(
        "Failed to clean up the uploaded Cloudinary file:",
        cleanupError,
      );
    }

    throw error;
  }
};

/**
 * Generate a short-lived download URL.
 * The route must verify access before calling this helper.
 */
const makeDownloadUrl = (document, { attachment = true } = {}) => {
  const resourceType = document.fileFormat === "pdf" ? "raw" : "image";
  const expiresAt = Math.floor(Date.now() / 1000) + 300;

  const downloadUrl = cloudinary.utils.private_download_url(
    document.cloudinaryPublicId,
    document.fileFormat,
    {
      resource_type: resourceType,
      type: "authenticated",
      expires_at: expiresAt,
      attachment,
    },
  );

  return { downloadUrl, expiresAt };
};

const FORMAT_TO_MIME = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const streamDocument = async (res, document) => {
  try {
    const { downloadUrl } = makeDownloadUrl(document, { attachment: true });
    const upstream = await fetch(downloadUrl);

    if (!upstream.ok) {
      console.error(
        "Document stream failed:",
        upstream.status,
        await upstream.text(),
      );
      return res.status(502).json({
        message: "The document could not be loaded from storage.",
      });
    }

    const contentType =
      FORMAT_TO_MIME[document.fileFormat] || "application/octet-stream";
    const rawFileName =
      document.originalFileName || document.documentName || "document";
    const safeFileName = rawFileName.replace(/["\r\n]/g, "");

    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${safeFileName}"`,
    );
    res.setHeader("Cache-Control", "private, no-store");

    return Readable.fromWeb(upstream.body).pipe(res);
  } catch (error) {
    console.error("Document stream error:", error);
    if (!res.headersSent) {
      return res.status(500).json({
        message: "Failed to stream document.",
      });
    }
  }
};

/**
 * OWNER: Upload a property-level document.
 * POST /document/:propertyId
 */
export const uploadPropertyDocument = async (req, res) => {
  try {
    if (req.user.role !== "owner") {
      return res.status(403).json({
        message: "Only property owners can upload property documents.",
      });
    }

    const { propertyId } = req.params;

    if (!isValidObjectId(propertyId)) {
      return res.status(400).json({
        message: "Invalid property ID.",
      });
    }

    const property = await Property.findOne({
      _id: propertyId,
      owner: req.user._id,
    });

    if (!property) {
      return res.status(404).json({
        message: "Property not found or you are not authorized.",
      });
    }

    const document = await uploadDocumentFile(req, {
      propertyId: property._id,
    });

    return res.status(201).json({
      message: "Property document uploaded successfully.",
      data: document,
    });
  } catch (error) {
    return sendError(res, error, "Failed to upload property document.");
  }
};

/**
 * OWNER: List all documents associated with an owned property.
 * Includes documents uploaded by tenants.
 * GET /document/:propertyId
 */
export const getPropertyDocuments = async (req, res) => {
  try {
    if (req.user.role !== "owner") {
      return res.status(403).json({
        message: "Only property owners can view property documents.",
      });
    }

    const { propertyId } = req.params;

    if (!isValidObjectId(propertyId)) {
      return res.status(400).json({
        message: "Invalid property ID.",
      });
    }

    const property = await Property.findOne({
      _id: propertyId,
      owner: req.user._id,
    });

    if (!property) {
      return res.status(404).json({
        message: "Property not found or you are not authorized.",
      });
    }

    const documents = await PropertyDocument.find({
      property: property._id,
    })
      .populate("uploadedBy", "username fullName email role")
      .populate("tenant", "fullName")
      .select("-fileUrl -cloudinaryPublicId")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      message: "Property documents fetched successfully.",
      data: documents,
    });
  } catch (error) {
    return sendError(res, error, "Failed to fetch property documents.");
  }
};

/**
 * TENANT: Upload a document to their own active tenancy.
 * The client cannot choose the property or tenant ID.
 * POST /document/mine
 */
export const uploadMyTenantDocument = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can upload tenancy documents.",
      });
    }

    const tenant = await Tenant.findOne({
      _id: req.user._id,
      isActive: true,
    });

    if (!tenant) {
      return res.status(404).json({
        message: "Active tenant profile not found.",
      });
    }

    if (!tenant.property) {
      return res.status(400).json({
        message: "Your tenant profile has no associated property.",
      });
    }

    const document = await uploadDocumentFile(req, {
      propertyId: tenant.property,
      tenantId: tenant._id,
    });

    return res.status(201).json({
      message: "Tenancy document uploaded successfully.",
      data: document,
    });
  } catch (error) {
    return sendError(res, error, "Failed to upload tenancy document.");
  }
};

/**
 * TENANT: List documents associated with their own tenancy.
 * GET /document/mine
 */

export const getMyTenantDocuments = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can view tenancy documents.",
      });
    }

    // Tenant JWT ID is the Tenant document ID
    const tenant = await Tenant.findOne({
      _id: req.user._id,
      isActive: true,
    }).populate("property", "propertyName address");

    if (!tenant) {
      return res.status(404).json({
        message: "Active tenant profile not found.",
      });
    }

    const documents = await PropertyDocument.find({
      tenant: tenant._id,
      property: tenant.property._id,
    })
      .populate("uploadedBy", "username fullName email role")
      .select("-fileUrl -cloudinaryPublicId")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      message: "Your tenancy documents fetched successfully.",
      data: documents,
      property: tenant.property,
    });
  } catch (error) {
    console.error("Get tenant documents error:", error);

    return res.status(500).json({
      message: "Failed to fetch your tenancy documents.",
    });
  }
};

/**
 * OWNER ONLY: Delete a document associated with an owned property.
 * DELETE /document/:propertyId/:documentId
 *
 * Tenant documents can be deleted only by the owner through this route.
 */
export const deletePropertyDocument = async (req, res) => {
  try {
    if (req.user.role !== "owner") {
      return res.status(403).json({
        message: "Only property owners can delete documents.",
      });
    }

    const { propertyId, documentId } = req.params;

    if (!isValidObjectId(propertyId) || !isValidObjectId(documentId)) {
      return res.status(400).json({
        message: "Invalid property ID or document ID.",
      });
    }

    const property = await Property.findOne({
      _id: propertyId,
      owner: req.user._id,
    });

    if (!property) {
      return res.status(404).json({
        message: "Property not found or you are not authorized.",
      });
    }

    const document = await PropertyDocument.findOne({
      _id: documentId,
      property: property._id,
    });

    if (!document) {
      return res.status(404).json({
        message: "Document not found.",
      });
    }

    const resourceType = document.fileFormat === "pdf" ? "raw" : "image";

    const cloudinaryResult = await cloudinary.uploader.destroy(
      document.cloudinaryPublicId,
      {
        resource_type: resourceType,
        type: "authenticated",
        invalidate: true,
      },
    );

    if (
      cloudinaryResult.result !== "ok" &&
      cloudinaryResult.result !== "not found"
    ) {
      return res.status(502).json({
        message: "Could not delete the file from Cloudinary. Please try again.",
      });
    }

    await document.deleteOne();

    return res.status(200).json({
      message: "Document deleted successfully.",
    });
  } catch (error) {
    return sendError(res, error, "Failed to delete document.");
  }
};

/**
 * OWNER: Download any document associated with an owned property.
 *
 * TENANT: Download only a document associated with their own tenancy.
 *
 * GET /document/:propertyId/:documentId/download
 */
export const getPropertyDocumentDownloadUrl = async (req, res) => {
  try {
    const { propertyId, documentId } = req.params;

    if (!isValidObjectId(propertyId) || !isValidObjectId(documentId)) {
      return res.status(400).json({
        message: "Invalid property ID or document ID.",
      });
    }

    let document;

    if (req.user.role === "owner") {
      const property = await Property.findOne({
        _id: propertyId,
        owner: req.user._id,
      });

      if (!property) {
        return res.status(404).json({
          message: "Property not found or you are not authorized.",
        });
      }

      document = await PropertyDocument.findOne({
        _id: documentId,
        property: property._id,
      });
    } else if (req.authRole === "tenant" || req.user.role === "tenant") {
      const tenant = await Tenant.findOne({
        _id: req.user._id,
        isActive: true,
      });

      if (
        !tenant ||
        !tenant.property ||
        tenant.property.toString() !== propertyId
      ) {
        return res.status(403).json({
          message: "You are not authorized for this property.",
        });
      }

      document = await PropertyDocument.findOne({
        _id: documentId,
        property: tenant.property,
        tenant: tenant._id,
      });
    } else {
      return res.status(403).json({
        message: "You are not authorized to download documents.",
      });
    }

    if (!document) {
      return res.status(404).json({
        message: "Document not found.",
      });
    }

    if (req.query.stream === "1") return streamDocument(res, document);

    const { downloadUrl, expiresAt } = makeDownloadUrl(document, {
      attachment: req.query.mode !== "view",
    });

    return res.status(200).json({
      message: "Secure download URL generated successfully.",
      data: {
        documentName: document.documentName,
        downloadUrl,
        expiresAt,
      },
    });
  } catch (error) {
    return sendError(res, error, "Failed to generate document download URL.");
  }
};

/**
 * TENANT: Download only documents associated with their own tenancy.
 * GET /document/mine/:documentId/download
 */

export const getMyTenantDocumentDownloadUrl = async (req, res) => {
  try {
    if (req.authRole !== "tenant") {
      return res.status(403).json({
        message: "Only tenants can download tenancy documents.",
      });
    }

    const { documentId } = req.params;

    if (!mongoose.isValidObjectId(documentId)) {
      return res.status(400).json({
        message: "Invalid document ID.",
      });
    }

    const tenant = await Tenant.findOne({
      _id: req.user._id,
      isActive: true,
    });

    if (!tenant) {
      return res.status(404).json({
        message: "Active tenant profile not found.",
      });
    }

    const document = await PropertyDocument.findOne({
      _id: documentId,
      tenant: tenant._id,
      property: tenant.property,
    });

    if (!document) {
      return res.status(404).json({
        message: "Document not found.",
      });
    }

    if (req.query.stream === "1") return streamDocument(res, document);

    const { downloadUrl, expiresAt } = makeDownloadUrl(document, {
      attachment: req.query.mode !== "view",
    });

    return res.status(200).json({
      message: "Secure download URL generated successfully.",
      data: {
        documentName: document.documentName,
        downloadUrl,
        expiresAt,
      },
    });
  } catch (error) {
    console.error("Tenant document download error:", error);

    return res.status(500).json({
      message: "Failed to generate document download URL.",
    });
  }
};

/**
 * OWNER ACCESS GATE (used by the owner-to-tenant document handlers below).
 * Returns the tenant only if it belongs to a property owned by this user.
 * Anything else is a 404 so tenant IDs cannot be probed.
 */
const getOwnerTenant = async (ownerId, tenantId) => {
  if (!isValidObjectId(tenantId)) {
    throw createHttpError(400, "Invalid tenant ID.");
  }

  const tenant = await Tenant.findById(tenantId);

  const property = tenant
    ? await Property.findOne({ _id: tenant.property, owner: ownerId }).select(
        "_id",
      )
    : null;

  if (!tenant || !property) {
    throw createHttpError(404, "Tenant not found or you are not authorized.");
  }

  return tenant;
};

/**
 * OWNER: upload a document for a selected tenant.
 * POST /document/owner/tenants/:tenantId
 */
export const uploadDocumentForTenant = async (req, res) => {
  try {
    if (req.user.role !== "owner") {
      return res.status(403).json({
        message: "Only property owners can upload documents for tenants.",
      });
    }

    const tenant = await getOwnerTenant(req.user._id, req.params.tenantId);

    // property and tenant always come from the verified tenant record
    const document = await uploadDocumentFile(req, {
      propertyId: tenant.property,
      tenantId: tenant._id,
    });

    return res.status(201).json({
      message: "Document uploaded successfully.",
      data: document,
    });
  } catch (error) {
    return sendError(res, error, "Failed to upload document.");
  }
};

/**
 * OWNER: list all documents of a selected tenant (owner and tenant uploads).
 * GET /document/owner/tenants/:tenantId
 */
export const getTenantDocumentsForOwner = async (req, res) => {
  try {
    if (req.user.role !== "owner") {
      return res.status(403).json({
        message: "Only property owners can view tenant documents.",
      });
    }

    const tenant = await getOwnerTenant(req.user._id, req.params.tenantId);

    const documents = await PropertyDocument.find({ tenant: tenant._id })
      .populate("uploadedBy", "username fullName email role")
      .select("-fileUrl -cloudinaryPublicId")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      message: "Documents fetched successfully.",
      data: documents,
      tenant: {
        _id: tenant._id,
        fullName: tenant.fullName,
        isActive: tenant.isActive,
      },
    });
  } catch (error) {
    return sendError(res, error, "Failed to fetch documents.");
  }
};

/**
 * OWNER: signed download/view URL for a tenant's document.
 * GET /document/owner/tenants/:tenantId/:documentId/download?mode=view
 */
export const getDocumentDownloadUrlForOwner = async (req, res) => {
  try {
    if (req.user.role !== "owner") {
      return res.status(403).json({
        message: "Only property owners can access this resource.",
      });
    }

    const { tenantId, documentId } = req.params;
    const tenant = await getOwnerTenant(req.user._id, tenantId);

    if (!isValidObjectId(documentId)) {
      return res.status(400).json({ message: "Invalid document ID." });
    }

    const document = await PropertyDocument.findOne({
      _id: documentId,
      tenant: tenant._id,
    });

    if (!document) {
      return res.status(404).json({ message: "Document not found." });
    }

    if (req.query.stream === "1") return streamDocument(res, document);

    const { downloadUrl, expiresAt } = makeDownloadUrl(document, {
      attachment: req.query.mode !== "view",
    });

    return res.status(200).json({
      message: "Secure download URL generated successfully.",
      data: {
        documentName: document.documentName,
        downloadUrl,
        expiresAt,
      },
    });
  } catch (error) {
    return sendError(res, error, "Failed to generate document download URL.");
  }
};

/**
 * OWNER ONLY: delete a tenant's document (file + record).
 * DELETE /document/owner/tenants/:tenantId/:documentId
 */
export const deleteTenantDocument = async (req, res) => {
  try {
    if (req.user.role !== "owner") {
      return res.status(403).json({
        message: "Only property owners can delete documents.",
      });
    }

    const { tenantId, documentId } = req.params;
    const tenant = await getOwnerTenant(req.user._id, tenantId);

    if (!isValidObjectId(documentId)) {
      return res.status(400).json({ message: "Invalid document ID." });
    }

    const document = await PropertyDocument.findOne({
      _id: documentId,
      tenant: tenant._id,
    });

    if (!document) {
      return res.status(404).json({ message: "Document not found." });
    }

    const resourceType = document.fileFormat === "pdf" ? "raw" : "image";

    const cloudinaryResult = await cloudinary.uploader.destroy(
      document.cloudinaryPublicId,
      {
        resource_type: resourceType,
        type: "authenticated",
        invalidate: true,
      },
    );

    if (
      cloudinaryResult.result !== "ok" &&
      cloudinaryResult.result !== "not found"
    ) {
      return res.status(502).json({
        message: "Could not delete the file from Cloudinary. Please try again.",
      });
    }

    await document.deleteOne();

    return res.status(200).json({ message: "Document deleted successfully." });
  } catch (error) {
    return sendError(res, error, "Failed to delete document.");
  }
};
