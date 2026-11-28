import { createHmac, randomInt, timingSafeEqual } from "crypto";
import mongoose from "mongoose";
import { User } from "../models/user.model.js";
import { Otp } from "../models/otp.model.js";
import { Tenant } from "../models/tenant.model.js";
import genToken from "../utils/genToken.js";

import { OTP_CONFIG } from "../config/policy.js";
import { sendOtpEmail, sendSignupEmails } from "../utils/email.js";
import { encrypt } from "../utils/crypto.js";

// HELPERS

// Normalize email or phone

const normalizeContact = (contact) => {
  return contact.trim().toLowerCase();
};

// Check whether contact is email or phone

const getContactType = (contact) => {
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact);

  return isEmail ? "email" : null;
};

// Generate HMAC hash of OTP

const hashOtp = (otp) => {
  if (!process.env.OTP_SECRET_KEY) {
    console.error(
      "OTP configuration error: OTP_SECRET_KEY is not configured.",
    );
    const err = new Error(
      "Server security configuration error. Please contact support.",
    );
    err.statusCode = 500;
    throw err;
  }

  return createHmac("sha256", process.env.OTP_SECRET_KEY)
    .update(otp)
    .digest("hex");
};

// Compare OTP hashes safely

const compareOtp = (enteredOtp, storedHash) => {
  const enteredHash = Buffer.from(hashOtp(enteredOtp), "hex");
  const savedHash = Buffer.from(storedHash, "hex");

  return (
    enteredHash.length === savedHash.length &&
    timingSafeEqual(enteredHash, savedHash)
  );
};

// Cookie settings
const getCookieOptions = (role) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
  maxAge: role === "tenant" ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000,
});

// Cookie clearing settings
const clearCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
};

// REGISTER OWNER

export const register = async (req, res) => {
  try {
    const { username, email, phone, aadhaarNumber, panNumber } = req.body;

    // Validate required fields

    if (!username || !email || !phone || !aadhaarNumber || !panNumber) {
      return res.status(400).json({
        message: "Username, email, phone, Aadhaar and PAN are required",
      });
    }

    // Validate data types

    if (
      typeof username !== "string" ||
      typeof email !== "string" ||
      typeof phone !== "string" ||
      typeof aadhaarNumber !== "string" ||
      typeof panNumber !== "string"
    ) {
      return res.status(400).json({
        message: "Invalid registration details",
      });
    }

    const normalizedUsername = username.trim().toLowerCase();
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = phone.trim();
    const normalizedAadhaar = aadhaarNumber.replace(/\\D/g, "");
    const normalizedPan = panNumber.trim().toUpperCase();

    // Username validation

    if (normalizedUsername.length < 3 || normalizedUsername.length > 30) {
      return res.status(400).json({
        message: "Username must be between 3 and 30 characters",
      });
    }

    // Email validation

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
      return res.status(400).json({
        message: "Please enter a valid email address",
      });
    }

    // Phone validation

    if (!/^\d{10}$/.test(normalizedPhone)) {
      return res.status(400).json({
        message: "Phone number must contain 10 digits",
      });
    }

    if (!/^\d{12}$/.test(normalizedAadhaar)) {
      return res
        .status(400)
        .json({ message: "Aadhaar number must contain exactly 12 digits." });
    }

    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(normalizedPan)) {
      return res
        .status(400)
        .json({ message: "Please enter a valid PAN number." });
    }

    // Check duplicate username, email, phone or identity numbers

    const existingUser = await User.findOne({
      $or: [
        { username: normalizedUsername },
        { email: normalizedEmail },
        { phone: normalizedPhone },
        { aadhaarNumber: normalizedAadhaar },
        { panNumber: normalizedPan },
      ],
    });

    if (existingUser) {
      return res.status(409).json({
        message: "Username, email, phone, Aadhaar or PAN already exists",
      });
    }

    // Create owner account

    const user = await User.create({
      username: normalizedUsername,
      email: normalizedEmail,
      phone: normalizedPhone,
      aadhaarNumber: normalizedAadhaar,
      panNumber: normalizedPan,
      role: "owner",
      isActive: true,
      tokenVersion: 0,
    });

    // Send signup confirmation to owner and notification to RentGuard admin.
    void sendSignupEmails({
      role: "owner",
      name: user.username,
      email: user.email,
      phone: user.phone,
      registeredAt: user.createdAt,
    });

    // Registration does not automatically log in

    return res.status(201).json({
      message:
        "Registration successful! Your account is pending verification. Our team will contact you after reviewing your details. You can log in using OTP.",
      user: {
        _id: user._id,
        username: user.username,
        email: user.email,
        phone: user.phone,
        role: user.role,
        verificationStatus: user.verificationStatus,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "Username, email, phone, Aadhaar or PAN already exists",
      });
    }

    console.error("Owner registration error:", error);

    return res.status(500).json({
      message: "Server error",
    });
  }
};

// REQUEST OTP

export const requestOtp = async (req, res) => {
  try {
    const { contact } = req.body;
    if (!contact || typeof contact !== "string") {
      return res.status(400).json({
        message: "Email address is required.",
      });
    }

    const normalizedContact = normalizeContact(contact);
    const contactType = getContactType(normalizedContact);

    if (!contactType) {
      return res.status(400).json({
        message: "Please enter a valid email address.",
      });
    }

    // Find active owner and tenant accounts
    const [owner, tenants] = await Promise.all([
      User.findOne({
        email: normalizedContact,
        role: "owner",
        isActive: true,
      }),

      Tenant.find({
        email: normalizedContact,
        isActive: true,
      }),
    ]);

    const responseMessage = "If an active account exists, an OTP will be sent.";

    // Do not reveal whether an account exists
    if (!owner && tenants.length === 0) {
      return res.status(200).json({
        message: responseMessage,
      });
    }

    // Generate six-digit OTP
    const otp = randomInt(
      10 ** (OTP_CONFIG.LENGTH - 1),
      10 ** OTP_CONFIG.LENGTH,
    ).toString();

    const hashedOtp = hashOtp(otp);

    const expiresAt = new Date(
      Date.now() + OTP_CONFIG.EXPIRY_MINUTES * 60 * 1000,
    );

    // Create or replace OTP
    try {
      await Otp.findOneAndUpdate(
        { contact: normalizedContact },
        {
          $set: {
            hash: hashedOtp,
            attempts: 0,
            expiresAt,
          },
        },
        {
          upsert: true,
          returnDocument: "after",
          runValidators: true,
          setDefaultsOnInsert: true,
        },
      );
    } catch (error) {
      if (error.code !== 11000) throw error;

      await Otp.updateOne(
        { contact: normalizedContact },
        {
          $set: {
            hash: hashedOtp,
            attempts: 0,
            expiresAt,
          },
        },
      );
    }

    // Send OTP through email
    try {
      await sendOtpEmail(normalizedContact, otp);
    } catch (emailError) {
      console.error(
        "OTP delivery failed for contact:",
        normalizedContact,
        emailError.message,
      );

      // Remove the undelivered OTP
      await Otp.deleteOne({
        contact: normalizedContact,
        hash: hashedOtp,
      });

      return res.status(emailError.statusCode || 503).json({
        message:
          emailError.message ||
          "Unable to send OTP email. Please try again later.",
      });
    }

    return res.status(200).json({
      message: responseMessage,
    });
  } catch (error) {
    console.error("Request OTP error:", error);

    return res.status(500).json({
      message: "Unable to process OTP request.",
    });
  }
};

// VERIFY OTP AND LOGIN OWNER

export const verifyOtp = async (req, res) => {
  try {
    const { contact, otp, role, accountId } = req.body;

    if (!contact || typeof contact !== "string") {
      return res.status(400).json({
        message: "Email or phone is required",
      });
    }

    if (role && !["owner", "tenant"].includes(role)) {
      return res.status(400).json({
        message: "Invalid account role",
      });
    }

    if (accountId && !mongoose.Types.ObjectId.isValid(accountId)) {
      return res.status(400).json({
        message: "Invalid account selection",
      });
    }

    if (
      typeof otp !== "string" ||
      otp.length !== OTP_CONFIG.LENGTH ||
      !/^\d+$/.test(otp)
    ) {
      return res.status(400).json({
        message: `OTP must contain ${OTP_CONFIG.LENGTH} digits`,
      });
    }

    const normalizedContact = normalizeContact(contact);
    const contactType = getContactType(normalizedContact);

    if (!contactType) {
      return res.status(400).json({
        message: "Please enter a valid email or phone number",
      });
    }

    // Spend one attempt atomically BEFORE comparing, so parallel guesses
    // can never exceed the attempt limit
    const otpRecord = await Otp.findOneAndUpdate(
      {
        contact: normalizedContact,
        expiresAt: { $gt: new Date() },
        attempts: { $lt: OTP_CONFIG.MAX_ATTEMPTS },
      },
      { $inc: { attempts: 1 } },
      { returnDocument: "after" },
    );

    if (!otpRecord) {
      return res.status(400).json({
        message: "Invalid or expired OTP. Please request a new OTP.",
      });
    }

    if (!compareOtp(otp, otpRecord.hash)) {
      if (otpRecord.attempts >= OTP_CONFIG.MAX_ATTEMPTS) {
        await Otp.deleteOne({ _id: otpRecord._id });

        return res.status(400).json({
          message: "Too many incorrect attempts. Please request a new OTP.",
        });
      }

      return res.status(400).json({
        message: "Invalid OTP",
        remainingAttempts: OTP_CONFIG.MAX_ATTEMPTS - otpRecord.attempts,
      });
    }

    // Find matching active accounts

    const [owner, tenants] = await Promise.all([
      User.findOne({
        [contactType]: normalizedContact,
        role: "owner",
        isActive: true,
      }),

      Tenant.find({
        [contactType]: normalizedContact,
        isActive: true,
      }),
    ]);

    const accounts = [];

    if (owner) {
      accounts.push({
        accountId: owner._id.toString(),
        role: "owner",
        displayName: owner.username,
        account: owner,
      });
    }

    tenants.forEach((tenant) => {
      accounts.push({
        accountId: tenant._id.toString(),
        role: "tenant",
        displayName: tenant.fullName,
        account: tenant,
      });
    });

    if (accounts.length === 0) {
      await Otp.deleteOne({ _id: otpRecord._id });

      return res.status(401).json({
        message: "No active account found. Please contact support.",
      });
    }

    // If multiple accounts match, ask user to select one

    if (!role && accounts.length > 1) {
      await Otp.updateOne({ _id: otpRecord._id }, { $inc: { attempts: -1 } });

      return res.status(200).json({
        message: "Please select an account",
        requiresAccountSelection: true,
        accounts: accounts.map(({ accountId, role, displayName }) => ({
          accountId,
          role,
          displayName,
        })),
      });
    }

    const roleAccounts = role
      ? accounts.filter((item) => item.role === role)
      : accounts;

    if (roleAccounts.length === 0) {
      return res.status(400).json({
        message: "Invalid account selection",
      });
    }

    if (!accountId && roleAccounts.length > 1) {
      await Otp.updateOne({ _id: otpRecord._id }, { $inc: { attempts: -1 } });

      return res.status(200).json({
        message: "Please select a tenancy",
        requiresAccountSelection: true,
        accounts: roleAccounts.map(({ accountId, role, displayName }) => ({
          accountId,
          role,
          displayName,
        })),
      });
    }

    const selectedAccount = accountId
      ? roleAccounts.find((item) => item.accountId === accountId)
      : roleAccounts[0];

    if (!selectedAccount) {
      return res.status(400).json({
        message: "Invalid account selection",
      });
    }

    const account = selectedAccount.account;
    const selectedRole = selectedAccount.role;

    // Consume OTP atomically
    const consumedOtp = await Otp.findOneAndDelete({
      _id: otpRecord._id,
      hash: otpRecord.hash,
      expiresAt: { $gt: new Date() },
    });

    if (!consumedOtp) {
      return res.status(400).json({
        message: "OTP is invalid, expired or already used.",
      });
    }

    // Set token version if missing
    if (account.tokenVersion === undefined || account.tokenVersion === null) {
      account.tokenVersion = 0;
    }

    // Mark account contact as verified
    if (selectedRole === "owner") {
      if (!account.verifiedAt) {
        account.verifiedAt = new Date();
      }
    } else {
      account.contactVerified = true;
    }

    await account.save();

    // Generate JWT
    const token = genToken({
      ...account.toObject(),
      role: selectedRole,
    });

    return res
      .status(200)
      .cookie("token", token, getCookieOptions(selectedRole))
      .json({
        message: "Login successful",
        data: {
          _id: account._id,
          username: account.username || account.fullName,
          fullName: account.fullName,
          email: account.email,
          phone: account.phone,
          role: selectedRole,
          ...(selectedRole === "owner"
            ? {
                verificationStatus: account.verificationStatus || "pending",
                verificationRejectionReason:
                  account.verificationRejectionReason || null,
                hasBankAccount: !!account.hasBankAccount,
                bankAccountMasked: account.bankDetails?.accountNumberLast4
                  ? `XXXXXX${account.bankDetails.accountNumberLast4}`
                  : null,
              }
            : {}),
        },
      });
  } catch (error) {
    console.error("Verify OTP error:", error);

    return res.status(500).json({
      message: "OTP verification failed",
    });
  }
};

// GET CURRENT OWNER

export const getUser = async (req, res) => {
  try {
    const user = req.user;
    const role = req.authRole;

    return res.status(200).json({
      message: "Account details fetched successfully",
      data: {
        _id: user._id,
        username: user.username || user.fullName,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        role,
        isActive: user.isActive,

        ...(role === "owner"
          ? {
              verifiedAt: user.verifiedAt,
              verificationStatus: user.verificationStatus || "pending",
              verificationRejectionReason:
                user.verificationRejectionReason || null,
              hasBankAccount: !!user.hasBankAccount,
              bankAccountMasked: user.bankDetails?.accountNumberLast4
                ? `XXXXXX${user.bankDetails.accountNumberLast4}`
                : null,
            }
          : {
              contactVerified: user.contactVerified,
            }),
      },
    });
  } catch (error) {
    console.error("Get account error:", error);

    return res.status(500).json({
      message: "Unable to fetch account details",
    });
  }
};

// LOGOUT CURRENT DEVICE

export const logout = async (req, res) => {
  try {
    return res.clearCookie("token", clearCookieOptions).status(200).json({
      message: "Logout successful",
    });
  } catch (error) {
    console.error("Logout error:", error);

    return res.status(500).json({
      message: "Logout failed",
    });
  }
};

// UPDATE OWNER PROFILE

export const updateProfile = async (req, res) => {
  try {
    const userId = req.user._id;
    const { username, email, phone } = req.body;

    const updates = {};

    // Username update
    if (username !== undefined) {
      if (typeof username !== "string" || !username.trim()) {
        return res.status(400).json({
          message: "Username cannot be empty",
        });
      }

      const normalizedUsername = username.trim().toLowerCase();

      if (normalizedUsername.length < 3 || normalizedUsername.length > 30) {
        return res.status(400).json({
          message: "Username must be between 3 and 30 characters",
        });
      }

      updates.username = normalizedUsername;
    }

    // Contact changes require a separate verification flow
    if (email !== undefined) {
      if (typeof email !== "string" || !email.trim()) {
        return res.status(400).json({
          message: "Email cannot be empty",
        });
      }

      const normalizedEmail = email.trim().toLowerCase();

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
        return res.status(400).json({
          message: "Please enter a valid email address",
        });
      }

      if (normalizedEmail !== req.user.email) {
        return res.status(400).json({
          message:
            "Email changes require OTP verification. This feature is not available yet.",
        });
      }
    }

    if (phone !== undefined) {
      if (typeof phone !== "string" || !phone.trim()) {
        return res.status(400).json({
          message: "Phone number cannot be empty",
        });
      }

      const normalizedPhone = phone.trim();

      if (!/^\d{10}$/.test(normalizedPhone)) {
        return res.status(400).json({
          message: "Phone number must contain 10 digits",
        });
      }

      if (normalizedPhone !== req.user.phone) {
        return res.status(400).json({
          message:
            "Phone changes require OTP verification. This feature is not available yet.",
        });
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        message: "Please provide at least one field to update",
      });
    }

    // Check duplicate username
    if (updates.username) {
      const existingUser = await User.findOne({
        username: updates.username,
        _id: { $ne: userId },
      });

      if (existingUser) {
        return res.status(409).json({
          message: "Username already exists",
        });
      }
    }

    // Update owner profile
    const updatedUser = await User.findByIdAndUpdate(
      userId,
      {
        $set: updates,
      },
      {
        returnDocument: "after",
        runValidators: true,
      },
    );

    if (!updatedUser) {
      return res.status(404).json({
        message: "User not found",
      });
    }

    return res.status(200).json({
      message: "Profile updated successfully",
      data: {
        _id: updatedUser._id,
        username: updatedUser.username,
        email: updatedUser.email,
        phone: updatedUser.phone,
        role: updatedUser.role,
        isActive: updatedUser.isActive,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "Username already exists",
      });
    }

    console.error("Update profile error:", error);

    return res.status(500).json({
      message: "Failed to update profile",
    });
  }
};

// GET /user/bank-account
export const getBankAccount = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        message: "User not found",
      });
    }

    if (
      !user.hasBankAccount ||
      !user.bankDetails ||
      !user.bankDetails.accountHolderName
    ) {
      return res.status(200).json({
        message: "Bank account fetched successfully",
        data: null,
      });
    }

    const {
      accountHolderName,
      bankName,
      ifscCode,
      accountNumberLast4,
      addedAt,
    } = user.bankDetails;

    return res.status(200).json({
      message: "Bank account fetched successfully",
      data: {
        accountHolderName,
        bankName: bankName || "",
        ifscCode,
        accountNumberMasked: accountNumberLast4
          ? `XXXXXX${accountNumberLast4}`
          : "XXXXXX",
        addedAt,
      },
    });
  } catch (error) {
    console.error("Get bank account error:", error.message);
    return res.status(500).json({
      message: "Unable to fetch bank account details",
    });
  }
};

// PUT /user/bank-account
export const saveBankAccount = async (req, res) => {
  try {
    const {
      accountHolderName,
      bankName,
      accountNumber,
      confirmAccountNumber,
      ifscCode,
    } = req.body;

    // Validate accountHolderName: 3 to 60 chars, letters, spaces, dots only
    if (typeof accountHolderName !== "string" || !accountHolderName.trim()) {
      return res.status(400).json({
        message: "Account holder name is required",
      });
    }

    const trimmedHolderName = accountHolderName.trim();
    if (!/^[a-zA-Z\s.]{3,60}$/.test(trimmedHolderName)) {
      return res.status(400).json({
        message:
          "Account holder name must be 3 to 60 characters and contain only letters, spaces, and dots",
      });
    }

    // Validate ifscCode: /^[A-Z]{4}0[A-Z0-9]{6}$/ (uppercase before checking)
    if (typeof ifscCode !== "string" || !ifscCode.trim()) {
      return res.status(400).json({
        message: "IFSC code is required",
      });
    }

    const trimmedIfsc = ifscCode.trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(trimmedIfsc)) {
      return res.status(400).json({
        message: "Please enter a valid IFSC code (e.g., HDFC0001234)",
      });
    }

    // Validate bankName: optional, max 60 chars
    let trimmedBankName = "";
    if (bankName !== undefined && bankName !== null && bankName !== "") {
      if (typeof bankName !== "string") {
        return res.status(400).json({
          message: "Bank name must be a string",
        });
      }
      trimmedBankName = bankName.trim();
      if (trimmedBankName.length > 60) {
        return res.status(400).json({
          message: "Bank name cannot exceed 60 characters",
        });
      }
    }

    const user = await User.findById(req.user._id).select(
      "+bankDetails.accountNumberEncrypted",
    );

    if (!user) {
      return res.status(404).json({
        message: "User not found",
      });
    }

    const hasExistingNumber = Boolean(
      user.bankDetails?.accountNumberEncrypted,
    );
    const rawAccountNumber =
      typeof accountNumber === "string" ? accountNumber.trim() : "";
    const rawConfirmAccountNumber =
      typeof confirmAccountNumber === "string"
        ? confirmAccountNumber.trim()
        : "";

    let encryptedAccountNumber = user.bankDetails?.accountNumberEncrypted;
    let last4 = user.bankDetails?.accountNumberLast4;

    if (!rawAccountNumber) {
      // If not sent on update, keep existing encrypted number
      if (!hasExistingNumber) {
        return res.status(400).json({
          message: "Account number is required",
        });
      }
    } else {
      // Validate accountNumber: digits only, 9 to 18 digits
      if (!/^\d{9,18}$/.test(rawAccountNumber)) {
        return res.status(400).json({
          message: "Account number must contain between 9 and 18 digits",
        });
      }

      // confirmAccountNumber must equal accountNumber
      if (rawAccountNumber !== rawConfirmAccountNumber) {
        return res.status(400).json({
          message: "Account numbers do not match",
        });
      }

      encryptedAccountNumber = encrypt(rawAccountNumber);
      last4 = rawAccountNumber.slice(-4);
    }

    const now = new Date();
    const addedAt = user.bankDetails?.addedAt || now;

    user.bankDetails = {
      accountHolderName: trimmedHolderName,
      bankName: trimmedBankName,
      ifscCode: trimmedIfsc,
      accountNumberEncrypted: encryptedAccountNumber,
      accountNumberLast4: last4,
      addedAt,
      updatedAt: now,
    };

    user.hasBankAccount = true;
    await user.save();

    const accountNumberMasked = last4 ? `XXXXXX${last4}` : "XXXXXX";

    return res.status(200).json({
      message: "Bank account saved successfully",
      data: {
        accountHolderName: user.bankDetails.accountHolderName,
        bankName: user.bankDetails.bankName,
        ifscCode: user.bankDetails.ifscCode,
        accountNumberMasked,
        addedAt: user.bankDetails.addedAt,
      },
    });
  } catch (error) {
    console.error("Save bank account error:", error.message);
    return res.status(500).json({
      message: "Unable to save bank account details",
    });
  }
};
