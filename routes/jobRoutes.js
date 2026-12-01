import express from "express";
import {
  createJob,
  getJobs,
  matchJobsWithAI,
  getRecruiterJobs,
  updateJob,
  deleteJob,
  applyJob,
  getMyApplications,
  getJobApplications,
  getAllRecruiterApplications,
  updateApplicationStatus,
} from "../controllers/jobController.js";
import protect from "../middlewares/authMiddleware.js";
import checkRole from "../middlewares/roleMiddleware.js";

const router = express.Router();

// Recruiter-specific routes (place static paths before parameterized :jobId routes)
router.get("/recruiter/my-jobs", protect, checkRole("recruiter"), getRecruiterJobs);
router.get("/recruiter/applications", protect, checkRole("recruiter"), getAllRecruiterApplications);
router.patch(
  "/applications/:applicationId/status",
  protect,
  checkRole("recruiter"),
  updateApplicationStatus
);

// Job seeker routes
router.get("/my-applications", protect, getMyApplications);
router.post("/match", protect, matchJobsWithAI);
router.get("/", protect, getJobs);
router.post("/:jobId/apply", protect, applyJob);

// Recruiter CRUD + per-job applications
router.post("/", protect, checkRole("recruiter"), createJob);
router.put("/:jobId", protect, checkRole("recruiter"), updateJob);
router.delete("/:jobId", protect, checkRole("recruiter"), deleteJob);
router.get("/:jobId/applications", protect, checkRole("recruiter"), getJobApplications);

export default router;
