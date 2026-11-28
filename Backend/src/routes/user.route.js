import express from "express";

import {
  register,
  getUser,
  updateProfile,
  getBankAccount,
  saveBankAccount,
} from "../controllers/user.controller.js";

import { isOwner, protect } from "../utils/protect.js";
import { registerIpLimiter, bankAccountLimiter } from "../utils/otpRateLimiter.js";

const router = express.Router();

// Owner registration
router.post("/register", registerIpLimiter, register);

// Protected owner routes
router.get("/get-user", protect, getUser);
router.put("/update-profile", protect, isOwner, updateProfile);

/**
 * @swagger
 * /user/bank-account:
 *   get:
 *     summary: Retrieve owner bank account details
 *     tags: [User]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Masked bank account details or null
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 data:
 *                   type: object
 *                   nullable: true
 *                   properties:
 *                     accountHolderName:
 *                       type: string
 *                     bankName:
 *                       type: string
 *                     ifscCode:
 *                       type: string
 *                     accountNumberMasked:
 *                       type: string
 *                     addedAt:
 *                       type: string
 *                       format: date-time
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Owner access required
 *   put:
 *     summary: Add or update owner bank account
 *     tags: [User]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - accountHolderName
 *               - ifscCode
 *             properties:
 *               accountHolderName:
 *                 type: string
 *                 example: John Doe
 *               bankName:
 *                 type: string
 *                 example: HDFC Bank
 *               accountNumber:
 *                 type: string
 *                 example: "123456789012"
 *               confirmAccountNumber:
 *                 type: string
 *                 example: "123456789012"
 *               ifscCode:
 *                 type: string
 *                 example: HDFC0001234
 *     responses:
 *       200:
 *         description: Bank account saved successfully
 *       400:
 *         description: Validation error
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Owner access required
 *       429:
 *         description: Rate limit exceeded
 */
router.get("/bank-account", protect, isOwner, getBankAccount);
router.put(
  "/bank-account",
  protect,
  isOwner,
  bankAccountLimiter,
  saveBankAccount,
);

export default router;
