import app from "./app.js";
import db from "./src/config/db.js";
import { startUnverifiedOwnerCleanup } from "./src/utils/cleanupUnverifiedOwners.js";

// Fail fast in production if required encryption key is missing
if (process.env.NODE_ENV === "production" && !process.env.BANK_ENCRYPTION_KEY?.trim()) {
  console.error("FATAL: BANK_ENCRYPTION_KEY environment variable is required in production.");
  process.exit(1);
}

// Database Connection
db()
  .then(() => {
    startUnverifiedOwnerCleanup();
  })
  .catch((err) => {
    console.error("Database connection error:", err);
  });

//Localhost
app.listen(process.env.PORT, () => {
  console.log(`Server is running on PORT ${process.env.PORT}`);
  // console.log("Server running on http://localhost:2000");
});
