import "dotenv/config";
import { connectDB } from "../config/db.js";
import sequelize from "../config/db.js";
import User from "../models/User.js";
import { setupCourseAssociations, ensureCourseSlugs } from "../models/Course.js";
import "../models/Module.js";
import "../models/Lesson.js";
import "../models/Quiz.js";
import "../models/QuizAttempt.js";
import "../models/Enrollment.js";
import "../models/LessonProgress.js";
import "../models/Review.js";
import "../models/Testimonial.js";
import "../models/Faculty.js";
import "../models/Programme.js";
import "../models/ProgrammeEnrollment.js";
import "../models/ProgrammePayment.js";
import "../models/EmailLog.js";
import "../models/TransferClaim.js";
import "../models/CourseFeedback.js";
import "../models/SiteSetting.js";
import "../models/ProgrammeCertificate.js";
import "../models/PartnerEnquiry.js";
import "../models/WebinarRegistration.js";
import "../models/Coupon.js";
import "../models/SponsorOrder.js";
import "../models/TrustedDevice.js";
// Newsletter and course-finder sign-ups (name and source added 28 December 2026).
import "../models/Subscriber.js";
import { ensureProgrammes, unlockFreeCourses } from "../services/programmes.js";
import { ensureModuleQuizzes } from "../services/quizBank.js";
import { removeUnpaidFoundations } from "../services/foundationsCleanup.js";

// Make sure associations are set up before syncing
setupCourseAssociations(User);

async function runSync() {
  try {
    console.log("Starting database sync...");
    await connectDB();
    await sequelize.sync({ alter: true });
    // Readable course links for courses made before 28 December 2026.
    try {
      const named = await ensureCourseSlugs();
      if (named) console.log(`Gave ${named} courses a readable link`);
    } catch (err) {
      console.error("Could not add course links:", err?.message);
    }
    // The confirmed webinar (6 January 2027), where the admin has not filled it in.
    try {
      const { fillConfirmedWebinar } = await import("../routes/webinar.js");
      const filled = await fillConfirmedWebinar();
      if (filled.length) console.log(`Webinar details filled in: ${filled.join(", ")}`);
    } catch (err) {
      console.error("Could not fill in the webinar details:", err?.message);
    }
    // Free courses are never locked by a programme pause (28 December 2026).
    try {
      const reopened = await unlockFreeCourses();
      if (reopened) console.log(`Reopened ${reopened} free-course enrolments`);
    } catch (err) {
      console.error("Could not reopen free courses:", err?.message);
    }
    // The two hybrid programmes and their Paystack links (services/programmes.js).
    await ensureProgrammes();
    // End-of-module quizzes for the 11 programme modules (never replaces a quiz
    // the team already has). A problem here must not stop the deploy.
    try {
      const added = await ensureModuleQuizzes();
      if (added.length) console.log(`Added module quizzes: ${added.join(", ")}`);
    } catch (err) {
      console.error("Could not add module quizzes:", err?.message);
    }
    // One-off (Esther, 26 Dec 2026): remove Foundations learners who did not pay.
    // Runs once; a problem here must not stop the deploy.
    try {
      console.log("Foundations clean-up:", JSON.stringify(await removeUnpaidFoundations()));
    } catch (err) {
      console.error("Foundations clean-up failed:", err?.message);
    }
    console.log("Database schema synced successfully via CI/CD!");
    process.exit(0);
  } catch (error) {
    console.error("Failed to sync database schema:", error);
    process.exit(1);
  }
}

runSync();
