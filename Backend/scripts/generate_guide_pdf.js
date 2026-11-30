import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";

const doc = new PDFDocument({
  margin: 40,
  size: "A4",
  info: {
    Title: "RentGuard - PPT Explanation & Viva Preparation Guide",
    Author: "Harneet Singh (2333325)",
    Subject: "B.Tech CSE Final Project Viva Guide",
  },
});

const outputPath = path.resolve("./RentGuard_Viva_and_PPT_Guide.pdf");
const stream = fs.createWriteStream(outputPath);
doc.pipe(stream);

// Styling helpers
const primaryColor = "#b45309"; // Amber / Gold theme
const darkColor = "#111827";
const grayColor = "#4b5563";
const lightBg = "#fef3c7";

function addHeader(title, subtitle) {
  doc.rect(40, 40, 515, 65).fill(lightBg);
  doc.fillColor(primaryColor).fontSize(18).font("Helvetica-Bold").text(title, 55, 50);
  doc.fillColor(grayColor).fontSize(10).font("Helvetica").text(subtitle, 55, 75);
  doc.y = 120;
}

function addSectionTitle(title) {
  doc.moveDown(0.8);
  doc.fillColor(primaryColor).fontSize(14).font("Helvetica-Bold").text(title);
  doc.strokeColor(primaryColor).lineWidth(1).moveTo(40, doc.y + 2).lineTo(555, doc.y + 2).stroke();
  doc.moveDown(0.6);
}

function addSlideExplanation(slideNo, title, bulletWhatItIs, bulletWhatToSay) {
  doc.fillColor(darkColor).fontSize(11).font("Helvetica-Bold").text(`Slide ${slideNo}: ${title}`);
  doc.fillColor(grayColor).fontSize(9.5).font("Helvetica");
  doc.text(`* What it shows: ${bulletWhatItIs}`, { indent: 10 });
  doc.fillColor("#047857").font("Helvetica-Bold").text(`* What to speak in Viva: `, { indent: 10, continued: true });
  doc.fillColor(darkColor).font("Helvetica").text(`"${bulletWhatToSay}"`);
  doc.moveDown(0.5);
}

function addQA(number, question, answer) {
  doc.fillColor(primaryColor).fontSize(10).font("Helvetica-Bold").text(`Q${number}. ${question}`);
  doc.fillColor(darkColor).fontSize(9).font("Helvetica").text(`Ans: ${answer}`, { indent: 10 });
  doc.moveDown(0.4);
}

// ================= PAGE 1 =================
addHeader("RENTGUARD - PRESENTATION & VIVA GUIDE", "Student: Harneet Singh | Roll No: 2333325 | B.Tech CSE | Amritsar Group of Colleges");

addSectionTitle("PART 1: Slide-by-Slide Simple Explanation (What to Speak)");

addSlideExplanation(
  1,
  "Title Slide",
  "Project name, tagline, author info.",
  "Good morning/afternoon respected examiners. My project is RentGuard, a full-stack, secure rental property management platform designed to connect property owners, tenants, and administrators seamlessly."
);

addSlideExplanation(
  2,
  "Introduction & Context",
  "High-level highlights: digital records, verified owners, online payments, role dashboards.",
  "RentGuard eliminates manual rental friction. It provides digital lease & unit management, ensures that only KYC-verified landlords can list properties, automates rent collection through Razorpay, and separates access into three tailored portals."
);

addSlideExplanation(
  3,
  "Problem Statement",
  "Traditional rental pain points: fake listings, lost paper receipts, delayed repairs, scattered chats.",
  "In traditional rental systems, tenants face fake or fraudulent listings, owners face tracking issues with manual paper rent slips, maintenance requests get lost on phone calls, and legal lease files are scattered across WhatsApp messages."
);

addSlideExplanation(
  4,
  "Project Objectives / Solution",
  "6 core pillars: Centralize, Verify, Secure Payments, Track, Store, Protect.",
  "RentGuard solves this with six goals: centralizing tenant-owner data, verifying owners via Aadhaar KYC, locking bills during checkout to prevent duplicate payments, tracking repairs with photo proof, storing files in Cloudinary, and securing logins with OTP."
);

addSlideExplanation(
  5,
  "Technology Stack",
  "MERN stack plus third-party cloud services.",
  "RentGuard is built on the MERN stack: React 19 and Tailwind CSS on frontend, Node.js and Express 5 REST API on backend, and MongoDB Atlas for database. We also integrated Razorpay for payments, Brevo for transactional emails, Cloudinary for file hosting, and PDFKit for invoice generation."
);

doc.addPage();

// ================= PAGE 2 =================
addSlideExplanation(
  6,
  "Three User Roles (RBAC)",
  "Portals for Property Owner, Tenant, and Admin.",
  "Our RBAC model defines three roles: Owners manage properties, units, bills, and repairs. Tenants browse verified homes, bundle bills for single-click payment, and raise tickets. Admins verify landlord Aadhaar KYC, monitor activity, and manage platform safety."
);

addSlideExplanation(
  7,
  "System Architecture",
  "3-Tier Architecture (Client -> Server -> Database/Services).",
  "The system follows a scalable 3-tier architecture: The React client is deployed on Vercel, the Express backend is hosted on Render, and data lives on MongoDB Atlas with external micro-services for payments, emails, and cloud storage."
);

addSlideExplanation(
  8,
  "Payment Workflow",
  "4-step secure payment pipeline with zero duplicate payments.",
  "When an owner generates a bill, the tenant can select it. The backend temporarily reserves the bill to prevent duplicate transactions. Once Razorpay processes the payment, the backend verifies the cryptographic HMAC signature, marks the bill as paid, generates a PDF receipt via PDFKit, and emails the tenant."
);

addSlideExplanation(
  9,
  "Admin Verification Gate",
  "Owner KYC flow before listings go live.",
  "To stop scam listings, every landlord must complete Aadhaar KYC verification. Administrators review submitted identity documents in an audit dashboard and approve them. Unverified landlords are blocked from listing properties by backend route guards."
);

addSlideExplanation(
  10,
  "Security Architecture",
  "6-Digit OTP, HTTP-Only JWT, Razorpay signatures, Rate limiting, Masked Aadhaar.",
  "Security is enforced at multiple layers: Passwordless 6-digit OTP login, httpOnly sameSite JWT cookies preventing XSS and CSRF token theft, IP/email rate limiting to prevent brute-force attacks, and server-side cryptographic signature verification for Razorpay."
);

addSlideExplanation(
  11,
  "Problems Solved (Impact Matrix)",
  "Direct before-and-after comparison table.",
  "RentGuard directly maps real problems to software solutions: fake listings are eliminated via Admin KYC, payment confusion is solved via bill locking and auto receipts, repair delays are solved with photo tickets, and lost documents are resolved via Cloudinary vaults."
);

addSlideExplanation(
  12,
  "Demonstration & Conclusion",
  "Live URL (rent-guard-1.vercel.app) and GitHub repository.",
  "RentGuard is fully deployed and production-tested on Vercel and Render. You can scan the QR code to interact with live listings, simulated payment checkouts, and role-based dashboards."
);

doc.addPage();

// ================= PAGE 3: TOP VIVA QUESTIONS =================
addSectionTitle("PART 2: Top 25 Viva Questions & Short Answers");

addQA(1, "What is the core purpose of RentGuard?", "To provide a secure, transparent, full-stack rental platform that eliminates fake listings via Admin KYC and automates billing and repair management.");

addQA(2, "Why did you choose MERN stack for RentGuard?", "JavaScript across client and server ensures fast development. React offers dynamic, component-driven UI; Express provides lightweight REST APIs; MongoDB provides flexible JSON-like document modeling.");

addQA(3, "How does the passwordless OTP login work?", "The backend generates a 6-digit cryptographic OTP, hashes it with SHA-256 in MongoDB with a 5-minute expiry, and emails the plain OTP using Brevo API. When verified, a secure JWT cookie is issued.");

addQA(4, "How is OTP spamming or brute-force prevented?", "Using express-rate-limit with a 3-tier defense: IP limiter (max 30/hr), email contact limiter (max 10/hr), and a 60-second cooldown limiter between resends.");

addQA(5, "How does the Razorpay payment flow ensure zero duplicate payments?", "Before redirecting to Razorpay checkout, the backend reserves the selected bills ('order locked'). No other payment can be initiated for those bills while active. Once paid, the status flips to 'paid'.");

addQA(6, "Why is payment verified on the backend instead of trusting the frontend?", "Frontend data can be manipulated using DevTools or Postman. Razorpay generates an HMAC SHA-256 signature combining the order ID and payment ID using the secret key. The backend independently calculates and verifies this signature.");

addQA(7, "What happens if a user closes the browser after paying on Razorpay?", "RentGuard implements a Razorpay Webhook endpoint (/payment/webhook) that receives server-to-server payment notifications from Razorpay and marks the bill paid asynchronously.");

addQA(8, "What is JWT and what does it contain in RentGuard?", "JSON Web Token contains user ID, role (owner/tenant/admin), email, and tokenVersion. It allows stateless authentication without querying the DB for every single request.");

addQA(9, "Where is the JWT stored and why?", "In an httpOnly, Secure, SameSite cookie. It cannot be accessed by client-side JavaScript, which protects against XSS token theft.");

addQA(10, "What is XSS and how does RentGuard prevent it?", "Cross-Site Scripting occurs when attackers inject malicious JS. RentGuard prevents it using httpOnly cookies (protecting session tokens), React JSX auto-escaping, and custom HTML escaping on server templates.");

addQA(11, "What is CORS and how is it configured in RentGuard?", "Cross-Origin Resource Sharing restricts frontend domains from accessing backend APIs. RentGuard configures Express cors() allowing only the Vercel frontend URL and localhost with credentials: true.");

addQA(12, "How are images and documents handled?", "Files are intercepted in RAM as a Buffer using Multer (memoryStorage), validated for MIME type and 5MB limit, and streamed directly to Cloudinary. Only the secure URL is saved in MongoDB.");

doc.addPage();

// ================= PAGE 4: VIVA QUESTIONS CONTINUED =================
addSectionTitle("PART 2: Top 25 Viva Questions & Short Answers (Contd.)");

addQA(13, "Why store files in Cloudinary instead of local server disk?", "Cloud storage ensures server statelessness. Free-tier cloud hosts like Render spin down or wipe local storage on redeploy, whereas Cloudinary provides persistent, optimized CDN delivery.");

addQA(14, "What is PDFKit used for in your project?", "PDFKit runs on the backend to dynamically generate official, formatted PDF rent invoices/receipts with payment transaction IDs and dates for tenants to download.");

addQA(15, "How does the Admin KYC Verification Gate work?", "New owners must submit Aadhaar & PAN details. Until an Admin approves them via the admin dashboard, backend route middleware blocks them from creating properties or listing units.");

addQA(16, "How is sensitive data like Aadhaar protected?", "Aadhaar numbers are masked on the frontend (showing only the last 4 digits) to protect privacy, and all network traffic is encrypted via HTTPS.");

addQA(17, "What is role-based access control (RBAC) and how is it implemented?", "A middleware (protect / roleGuard) checks the role in the decoded JWT. If a tenant tries to call an owner-only endpoint (e.g., adding a property), the server rejects it with HTTP 403 Forbidden.");

addQA(18, "How do repair and maintenance tickets work?", "Tenants create a ticket with issue description, priority (low/medium/high), and uploaded photos. The landlord views it on their dashboard and can update status to 'In Progress' or 'Resolved'.");

addQA(19, "Can tenants pay multiple bills together?", "Yes! RentGuard supports bill bundling. A tenant can select rent + electricity + maintenance and pay them in a single combined Razorpay transaction.");

addQA(20, "What is the tokenVersion field in your user model?", "It enables instant server-side logout / session invalidation. Incrementing tokenVersion invalidates all existing JWTs for that user even if the token expiry has not passed.");

addQA(21, "Why MongoDB over MySQL/PostgreSQL for this project?", "MongoDB's flexible schema handles varying property details, nested unit structures, dynamic utility bills, and JSON-native communication with Express.");

addQA(22, "What are Mongoose indexes used for in RentGuard?", "Indexes on fields like email, contact, and razorpayOrderId speed up lookup queries and enforce unique constraints.");

addQA(23, "How does move-out management work?", "A tenant can submit a move-out request. The landlord inspects the unit, settles any outstanding dues, and finalizes the move-out, which frees up the unit for future tenants.");

addQA(24, "Where is the application hosted?", "Frontend is hosted on Vercel (providing CI/CD and edge network delivery), and the backend is deployed as a Web Service on Render connected to a MongoDB Atlas cluster.");

addQA(25, "What are the future enhancements for RentGuard?", "1. Integration with Digilocker for automated instant Aadhaar verification. 2. Automated monthly recurring rent deductions (Razorpay Subscriptions). 3. In-app real-time chat via WebSockets.");

doc.end();

stream.on("finish", () => {
  console.log("PDF created successfully at:", outputPath);
});
