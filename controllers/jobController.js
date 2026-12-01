import Job from "../models/Job.js";
import Application from "../models/Application.js";
import User from "../models/User.js";
import Resume from "../models/Resume.js";
import { model } from "../configs/ai.js";

const ALLOWED_APPLICATION_STATUSES = [
  "pending",
  "reviewed",
  "shortlisted",
  "interviewing",
  "accepted",
  "rejected",
];

const ALLOWED_JOB_STATUSES = ["open", "paused", "closed"];

const normalizeSkills = (skills) => {
  if (Array.isArray(skills)) {
    return skills.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof skills === "string") {
    return skills
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
};

// Create a new job (recruiter only)
// POST /api/jobs
export const createJob = async (req, res) => {
  try {
    const {
      title,
      company,
      location,
      jobType,
      salary,
      experienceLevel,
      description,
      requiredSkills,
      applicationLink,
      contactEmail,
      status,
    } = req.body;

    if (!title || !description) {
      return res.status(400).json({ message: "Title and description are required" });
    }

    const recruiter = req.user || (await User.findById(req.userId));
    if (!recruiter || recruiter.role !== "recruiter") {
      return res.status(403).json({ message: "Only recruiters can post jobs" });
    }

    const newJob = await Job.create({
      title: title.trim(),
      company: (company ?? recruiter.company ?? "").trim(),
      location: (location || "Remote").trim(),
      jobType: jobType || "Full-time",
      salary: (salary || "").trim(),
      experienceLevel: (experienceLevel || "").trim(),
      description,
      requiredSkills: normalizeSkills(requiredSkills),
      applicationLink: (applicationLink || "").trim(),
      contactEmail: (contactEmail || recruiter.email || "").trim(),
      status: ALLOWED_JOB_STATUSES.includes(status) ? status : "open",
      postedBy: recruiter._id,
    });

    const populatedJob = await Job.findById(newJob._id).populate(
      "postedBy",
      "name email company website"
    );

    res.status(201).json({ message: "Job posted successfully", job: populatedJob });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Get all open jobs with optional filters (for job seekers)
// GET /api/jobs
export const getJobs = async (req, res) => {
  try {
    const { skill, jobType, location, search } = req.query;
    const query = { status: "open" };

    if (jobType && jobType !== "All") {
      query.jobType = jobType;
    }
    if (location && location.trim()) {
      query.location = { $regex: location.trim(), $options: "i" };
    }
    if (skill && skill.trim()) {
      query.requiredSkills = { $regex: skill.trim(), $options: "i" };
    }
    if (search && search.trim()) {
      const regex = { $regex: search.trim(), $options: "i" };
      query.$or = [
        { title: regex },
        { company: regex },
        { description: regex },
        { requiredSkills: regex },
      ];
    }

    const jobs = await Job.find(query)
      .populate("postedBy", "name email company website")
      .sort({ createdAt: -1 })
      .lean();

    // Mark which jobs the current user already applied to
    const userApps = await Application.find({ applicant: req.userId })
      .select("job status")
      .lean();
    const appMap = new Map(userApps.map((a) => [String(a.job), a.status]));

    const enrichedJobs = jobs.map((job) => ({
      ...job,
      hasApplied: appMap.has(String(job._id)),
      applicationStatus: appMap.get(String(job._id)) || null,
    }));

    res.json({ jobs: enrichedJobs });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Match open jobs with user's resume/skills using Gemini AI
// POST /api/jobs/match
export const matchJobsWithAI = async (req, res) => {
  try {
    const { resumeId } = req.body || {};

    let resumes = [];
    if (resumeId) {
      const selected = await Resume.findOne({ _id: resumeId, userId: req.userId }).lean();
      if (selected) resumes = [selected];
    } else {
      resumes = await Resume.find({ userId: req.userId }).lean();
    }

    const userSkills = Array.from(
      new Set(resumes.flatMap((r) => r.skills || []).map((s) => s.trim()).filter(Boolean))
    );
    const userSummaries = resumes
      .map((r) => `${r.personal_info?.profession || ""} ${r.professional_summary || ""}`.trim())
      .filter(Boolean)
      .join(" | ");

    const jobs = await Job.find({ status: "open" })
      .populate("postedBy", "name email company website")
      .sort({ createdAt: -1 })
      .lean();

    if (jobs.length === 0) {
      return res.json({ matches: [], usedAI: false });
    }

    if (userSkills.length === 0 && !userSummaries) {
      return res.status(400).json({
        message: "Please add skills or a professional summary to your resume first so AI can match jobs.",
      });
    }

    // Deterministic skill-overlap score helper for fallback or enrichment
    const computeFallbackMatches = () => {
      const lowerUserSkills = userSkills.map((s) => s.toLowerCase());
      return jobs
        .map((job) => {
          const reqSkills = job.requiredSkills || [];
          const matched = reqSkills.filter((rs) =>
            lowerUserSkills.some(
              (us) => us.includes(rs.toLowerCase()) || rs.toLowerCase().includes(us)
            )
          );
          const score =
            reqSkills.length > 0
              ? Math.round((matched.length / reqSkills.length) * 100)
              : 50;
          return {
            jobId: String(job._id),
            matchScore: score,
            matchedSkills: matched,
            matchReason:
              matched.length > 0
                ? `Matches your skills: ${matched.join(", ")}`
                : "General role match based on your profile",
          };
        })
        .sort((a, b) => b.matchScore - a.matchScore);
    };

    try {
      const compactJobs = jobs.map((j) => ({
        jobId: String(j._id),
        title: j.title,
        company: j.company || j.postedBy?.company || "",
        requiredSkills: j.requiredSkills || [],
        description: (j.description || "").slice(0, 300),
      }));

      const prompt = `
        You are an AI job matching assistant.
        Compare the candidate's resume profile against the available jobs posted on this platform.
        Return ONLY valid JSON (no markdown fences) as an array of objects sorted by highest matchScore first:
        [
          {
            "jobId": "...",
            "matchScore": 0-100,
            "matchedSkills": ["skill1"],
            "matchReason": "Short 1-sentence reason why this job fits"
          }
        ]

        Candidate Skills: ${JSON.stringify(userSkills)}
        Candidate Summary: ${userSummaries}

        Available Jobs:
        ${JSON.stringify(compactJobs)}
      `;

      const result = await model.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: prompt,
      });

      const cleaned = (result.text || "")
        .replace(/```json/gi, "")
        .replace(/```/g, "")
        .trim();

      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        return res.json({ matches: parsed, usedAI: true });
      }
    } catch (aiErr) {
      console.log("AI JOB MATCH FALLBACK:", aiErr.message);
    }

    return res.json({ matches: computeFallbackMatches(), usedAI: false });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Get jobs posted by the logged-in recruiter with application counts
// GET /api/jobs/recruiter/my-jobs
export const getRecruiterJobs = async (req, res) => {
  try {
    const jobs = await Job.find({ postedBy: req.userId })
      .populate("postedBy", "name email company")
      .sort({ createdAt: -1 })
      .lean();

    const jobIds = jobs.map((j) => j._id);
    const applications = await Application.find({ job: { $in: jobIds } })
      .select("job status")
      .lean();

    const statsByJob = {};
    for (const app of applications) {
      const key = String(app.job);
      if (!statsByJob[key]) {
        statsByJob[key] = {
          total: 0,
          pending: 0,
          reviewed: 0,
          shortlisted: 0,
          interviewing: 0,
          accepted: 0,
          rejected: 0,
        };
      }
      statsByJob[key].total += 1;
      if (statsByJob[key][app.status] !== undefined) {
        statsByJob[key][app.status] += 1;
      }
    }

    const enrichedJobs = jobs.map((job) => ({
      ...job,
      applicationStats: statsByJob[String(job._id)] || {
        total: 0,
        pending: 0,
        reviewed: 0,
        shortlisted: 0,
        interviewing: 0,
        accepted: 0,
        rejected: 0,
      },
    }));

    res.json({ jobs: enrichedJobs });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Update a job (recruiter owner only)
// PUT /api/jobs/:jobId
export const updateJob = async (req, res) => {
  try {
    const { jobId } = req.params;
    const job = await Job.findById(jobId);

    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }
    if (String(job.postedBy) !== String(req.userId)) {
      return res.status(403).json({ message: "You can only edit your own jobs" });
    }

    const {
      title,
      company,
      location,
      jobType,
      salary,
      experienceLevel,
      description,
      requiredSkills,
      applicationLink,
      contactEmail,
      status,
    } = req.body;

    if (title !== undefined) job.title = title.trim();
    if (company !== undefined) job.company = company.trim();
    if (location !== undefined) job.location = location.trim();
    if (jobType !== undefined) job.jobType = jobType;
    if (salary !== undefined) job.salary = salary.trim();
    if (experienceLevel !== undefined) job.experienceLevel = experienceLevel.trim();
    if (description !== undefined) job.description = description;
    if (requiredSkills !== undefined) job.requiredSkills = normalizeSkills(requiredSkills);
    if (applicationLink !== undefined) job.applicationLink = applicationLink.trim();
    if (contactEmail !== undefined) job.contactEmail = contactEmail.trim();
    if (status !== undefined && ALLOWED_JOB_STATUSES.includes(status)) {
      job.status = status;
    }

    await job.save();
    res.json({ message: "Job updated successfully", job });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Delete a job and its applications (recruiter owner only)
// DELETE /api/jobs/:jobId
export const deleteJob = async (req, res) => {
  try {
    const { jobId } = req.params;
    const job = await Job.findById(jobId);

    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }
    if (String(job.postedBy) !== String(req.userId)) {
      return res.status(403).json({ message: "You can only delete your own jobs" });
    }

    await Application.deleteMany({ job: jobId });
    await Job.findByIdAndDelete(jobId);

    res.json({ message: "Job and its applications deleted successfully" });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Apply to a job (job seeker)
// POST /api/jobs/:jobId/apply
export const applyJob = async (req, res) => {
  try {
    const { jobId } = req.params;
    const { resumeId, coverNote } = req.body || {};

    const applicant = req.user || (await User.findById(req.userId));
    if (!applicant) {
      return res.status(401).json({ message: "Invalid user" });
    }
    if (applicant.role === "recruiter") {
      return res.status(403).json({ message: "Recruiters cannot apply to jobs" });
    }

    const job = await Job.findById(jobId).populate("postedBy", "name email company");
    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }
    if (job.status !== "open") {
      return res.status(400).json({ message: "This job is no longer accepting applications" });
    }

    let validResumeId = null;
    if (resumeId) {
      const resume = await Resume.findOne({ _id: resumeId, userId: applicant._id });
      if (!resume) {
        return res.status(404).json({ message: "Selected resume not found" });
      }
      validResumeId = resume._id;
    }

    const existing = await Application.findOne({
      applicant: applicant._id,
      job: job._id,
    });

    const recruiterEmail = job.contactEmail || job.postedBy?.email || "";

    if (existing) {
      return res.status(200).json({
        message: "You have already applied to this job",
        alreadyApplied: true,
        application: existing,
        jobTitle: job.title,
        company: job.company || job.postedBy?.company || "",
        applicationLink: job.applicationLink || "",
        recruiterEmail,
      });
    }

    const application = await Application.create({
      applicant: applicant._id,
      job: job._id,
      resumeId: validResumeId,
      coverNote: (coverNote || "").trim(),
    });

    res.status(201).json({
      message: "Applied successfully",
      alreadyApplied: false,
      application,
      jobTitle: job.title,
      company: job.company || job.postedBy?.company || "",
      applicationLink: job.applicationLink || "",
      recruiterEmail,
    });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Job seeker views their own submitted applications & statuses
// GET /api/jobs/my-applications
export const getMyApplications = async (req, res) => {
  try {
    const applications = await Application.find({ applicant: req.userId })
      .populate({
        path: "job",
        select: "title company location jobType salary applicationLink contactEmail status postedBy",
        populate: { path: "postedBy", select: "name email company" },
      })
      .populate("resumeId", "title")
      .sort({ createdAt: -1 });

    res.json({ applications });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Recruiter views applications for a specific job
// GET /api/jobs/:jobId/applications
export const getJobApplications = async (req, res) => {
  try {
    const { jobId } = req.params;
    const job = await Job.findById(jobId);
    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }
    if (String(job.postedBy) !== String(req.userId)) {
      return res.status(403).json({ message: "Access denied" });
    }

    const applications = await Application.find({ job: jobId })
      .populate("applicant", "name email contactNumber")
      .populate(
        "resumeId",
        "title personal_info professional_summary skills experience project education"
      )
      .sort({ createdAt: -1 });

    res.json({ job, applications });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Recruiter views all applications across all their jobs
// GET /api/jobs/recruiter/applications
export const getAllRecruiterApplications = async (req, res) => {
  try {
    const { status, jobId } = req.query;
    const recruiterJobs = await Job.find({ postedBy: req.userId }).select("_id").lean();
    const recruiterJobIds = recruiterJobs.map((j) => j._id);

    const query = { job: { $in: recruiterJobIds } };
    if (jobId && jobId !== "all") {
      query.job = jobId;
    }
    if (status && status !== "all") {
      query.status = status;
    }

    const applications = await Application.find(query)
      .populate("job", "title company location jobType status")
      .populate("applicant", "name email contactNumber")
      .populate(
        "resumeId",
        "title personal_info professional_summary skills experience project education"
      )
      .sort({ createdAt: -1 });

    res.json({ applications });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Recruiter updates an application's status (review, shortlist, interview, accept, reject)
// PATCH /api/jobs/applications/:applicationId/status
export const updateApplicationStatus = async (req, res) => {
  try {
    const { applicationId } = req.params;
    const { status, recruiterNotes, interviewDetails } = req.body;

    if (!ALLOWED_APPLICATION_STATUSES.includes(status)) {
      return res.status(400).json({
        message: `Invalid status. Allowed: ${ALLOWED_APPLICATION_STATUSES.join(", ")}`,
      });
    }

    const application = await Application.findById(applicationId).populate("job");
    if (!application) {
      return res.status(404).json({ message: "Application not found" });
    }

    if (!application.job || String(application.job.postedBy) !== String(req.userId)) {
      return res.status(403).json({ message: "Access denied" });
    }

    application.status = status;
    application.statusUpdatedAt = new Date();

    if (recruiterNotes !== undefined) {
      application.recruiterNotes = recruiterNotes;
    }
    if (interviewDetails !== undefined) {
      application.interviewDetails = {
        date: interviewDetails.date || "",
        time: interviewDetails.time || "",
        mode: interviewDetails.mode || "Video Call",
        meetingLink: interviewDetails.meetingLink || "",
        location: interviewDetails.location || "",
        notes: interviewDetails.notes || "",
      };
    }

    await application.save();

    const updated = await Application.findById(application._id)
      .populate("job", "title company location jobType status")
      .populate("applicant", "name email contactNumber")
      .populate(
        "resumeId",
        "title personal_info professional_summary skills experience project education"
      );

    res.json({ message: `Application marked as ${status}`, application: updated });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};
