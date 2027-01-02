// controllers/admissionController.js
const Admission = require("../models/Admission");
const Enquiry = require("../models/Enquiry");
const Student = require("../models/Student");
const Course = require("../models/Course");
const { generateFeeSchedule, generateFeeScheduleWithScholarship } = require("../utils/feeGenerator");
const { createStudentUserAccount } = require("./studentController");

const Test = require("../models/Test");
const TestSubmission = require("../models/TestSubmission");

// @desc    Get all admissions
// @route   GET /api/admissions
// @access  Private (Admin, Front Office, Accountant)
exports.getAdmissions = async (req, res) => {
  console.log("Backend received params:", req.query);

  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      course,
      batch,
      faculty,
      startDate,
      endDate,
      sortBy = "admissionDate",
      sortOrder = "desc",
    } = req.query;

    // Build filter object
    const filter = {};

    // Search filter
    if (search) {
      filter.$or = [
        { fullName: { $regex: search, $options: "i" } },
        { admissionNo: { $regex: search, $options: "i" } },
        { mobileNumber: { $regex: search, $options: "i" } },
        { aadharNumber: { $regex: search, $options: "i" } },
      ];
    }

    // Status filter
    if (req.query.status === "on_hold") {
      // Overall Student.status no longer means "on hold" once any course is
      // still active — resolve "who has a course on hold" directly from
      // Student's per-course fields instead of the derived single status.
      const heldStudents = await Student.find({
        $or: [
          { primaryCourseStatus: "on_hold" },
          { additionalCourses: { $elemMatch: { status: "on_hold", isActive: { $ne: false } } } },
        ],
      }).select("admissionId");
      filter._id = { $in: heldStudents.map(s => s.admissionId) };
    } else if (req.query.status) {
      filter.status = req.query.status;
    }

    // Course filter
    if (course && course !== "all") {
      filter.course = { $regex: `^${course}$`, $options: "i" };
    }

    


    // Batch filter
    if (batch && batch !== "all") {
      filter.batchTime = { $regex: `^${batch.trim()}$`, $options: "i" };
    }

    // Faculty filter
    if (faculty && faculty !== "all") {
      filter.facultyAllot = { $regex: `^${faculty}$`, $options: "i" };
    }

    // Date range filter
    if (startDate && endDate) {
      filter.admissionDate = {
        $gte: new Date(startDate + "T00:00:00.000Z"),
        $lte: new Date(endDate + "T23:59:59.999Z"),
      };
    }

    // Build sort object
    let sortObject = {};
    const fieldMapping = {
      studentId: "admissionNo",
      name: "fullName",
      course: "course",
      admissionDate: "admissionDate",
    };

    const dbField = fieldMapping[sortBy] || sortBy || "admissionDate";
    const sortDirection = sortOrder === "asc" ? 1 : -1;
    sortObject[dbField] = sortDirection;

    // Execute query with pagination
    // Execute query with pagination
        const [admissionDocs, total] = await Promise.all([
      Admission.find(filter)
        .sort(sortObject)
        .limit(limit * 1)
        .skip((page - 1) * limit)
        .lean(),
      Admission.countDocuments(filter),
    ]);

    // ── Pull live batch/faculty from Student for any converted admissions ──
    const admissionIds = admissionDocs.map((a) => a._id);
    const linkedStudents = await Student.find({
      admissionId: { $in: admissionIds },
    }).select("admissionId batchTime facultyAllot additionalCourses primaryCourseStatus course courseCode");

    const studentMap = {};
    linkedStudents.forEach((s) => {
      studentMap[s.admissionId.toString()] = s;
    });

    // Picks the course most relevant to whichever list is asking:
    // - "on_hold" list  → the course that's actually on hold
    // - "completed" list → the course that's actually completed
    // - everything else (Admission List / default) → whichever course is active
    const pickCourseForContext = (student, statusFilter) => {
      const fallback = { course: student.course, courseId: student.courseCode };

      if (statusFilter === "on_hold") {
        if (student.primaryCourseStatus === "on_hold") return fallback;
        const heldAdditional = (student.additionalCourses || []).find(
          ac => ac.isActive !== false && ac.status === "on_hold"
        );
        if (heldAdditional) {
          return { course: heldAdditional.courseName, courseId: heldAdditional.courseId };
        }
        return fallback;
      }

      if (statusFilter === "completed") {
        if (student.primaryCourseStatus === "completed") return fallback;
        const completedAdditional = (student.additionalCourses || []).find(
          ac => ac.isActive !== false && ac.status === "completed"
        );
        if (completedAdditional) {
          return { course: completedAdditional.courseName, courseId: completedAdditional.courseId };
        }
        return fallback;
      }

      // Default (Admission List): show whichever course is active
      if (student.primaryCourseStatus === "active" || !student.primaryCourseStatus) {
        return fallback;
      }
      const activeAdditional = (student.additionalCourses || []).find(
        ac => ac.isActive !== false && ac.status === "active"
      );
      if (activeAdditional) {
        return { course: activeAdditional.courseName, courseId: activeAdditional.courseId };
      }
      return fallback;
    };

    const admissions = admissionDocs.map((admission) => {
      const liveStudent = studentMap[admission._id.toString()];
      if (liveStudent) {
        const { course, courseId } = pickCourseForContext(liveStudent, req.query.status);
        return {
          ...admission,
          course: course || admission.course,
          courseId: courseId || admission.courseId,
          batchTime: liveStudent.batchTime || admission.batchTime,
          facultyAllot: liveStudent.facultyAllot || admission.facultyAllot,
          primaryCourseStatus: liveStudent.primaryCourseStatus || "active",
          additionalCourses: (liveStudent.additionalCourses || [])
            .filter(ac => ac.isActive !== false)
            .map(ac => ({
              _id: ac._id,
              courseName: ac.courseName,
              status: ac.status || "active",
            })),
        };
      }
      return admission;
    });



    res.json({
      success: true,
      count: admissions.length,
      total,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
      data: admissions,
    });
  } catch (error) {
    console.error("Get admissions error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Get single admission
// @route   GET /api/admissions/:id
// @access  Private (Admin, Front Office, Accountant)
exports.getAdmission = async (req, res) => {
  try {
    const admission = await Admission.findById(req.params.id).lean();

    if (!admission) {
      return res.status(404).json({
        success: false,
        message: "Admission not found",
      });
    }

    // ── Pull live batch/faculty/course from Student if this admission was converted ──
    const linkedStudent = await Student.findOne({
      admissionId: admission._id,
    }).select("batchTime facultyAllot course courseCode");

    if (linkedStudent) {
      admission.batchTime = linkedStudent.batchTime || admission.batchTime;
      admission.facultyAllot = linkedStudent.facultyAllot || admission.facultyAllot;
      admission.course = linkedStudent.course || admission.course;
      admission.courseId = linkedStudent.courseCode || admission.courseId;
    }

    res.json({
      success: true,
      data: admission,
    });
  } catch (error) {
    console.error("Get admission error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Create new admission (WITH AUTO STUDENT CREATION)
// @route   POST /api/admissions
// @access  Private (Admin, Front Office)
exports.createAdmission = async (req, res) => {


  let scholarshipBody = req.body.scholarship;
if (typeof scholarshipBody === 'string') {
  try {
    scholarshipBody = JSON.parse(scholarshipBody);
  } catch (e) {
    scholarshipBody = null;
  }
}

const hasScholarship = req.body.hasScholarship === true || req.body.hasScholarship === 'true';

  console.log("req.file:", req.file);        // should print file info now
  console.log("Content-Type:", req.headers["content-type"]); // should show boundary
  try {
    console.log("📦 Create Admission - Request Body:", req.body);

     let photoUrl = null;
    if (req.file) {
      const { uploadToCloudinary } = require("../config/cloudinary");
      const result = await uploadToCloudinary(req.file.buffer);
      photoUrl = result.secure_url;
    }

    

    // Block emails that already belong to another login account
    const loginEmail = req.body.email?.toLowerCase().trim();
    if (loginEmail && await require("../models/user").exists({ email: loginEmail })) {
      return res.status(400).json({
        success: false,
        message: `${loginEmail} is already used by another account. Use a different email.`,
      });
    }

    // Create admission data
    const admissionData = {
      admissionNo: req.body.admissionNo,
      admissionDate: req.body.admissionDate || new Date(),
      admissionBy: req.body.admissionBy || (req.user ? req.user.name : "Admin"),
      fullName: req.body.fullName,
      dateOfBirth: req.body.dateOfBirth,
      gender: req.body.gender,
      fatherName: req.body.fatherName,
      motherName: req.body.motherName,
      email: req.body.email?.toLowerCase().trim(),
      mobileNumber: req.body.mobileNumber,
      whatsappNumber: req.body.whatsappNumber || "",      
      fatherNumber: req.body.fatherNumber,
      motherNumber: req.body.motherNumber,
      alternateNumber: req.body.alternateNumber || "",
      aadharNumber: req.body.aadharNumber || "",
      address: req.body.address,
      city: req.body.city,
      state: req.body.state,
      pincode: req.body.pincode,
      place: req.body.place || "",
      lastQualification: req.body.lastQualification,
      percentage: req.body.percentage || "",
      yearOfPassing: req.body.yearOfPassing && req.body.yearOfPassing !== "" ? req.body.yearOfPassing : null,
      schoolCollege: req.body.schoolCollege || "",
      course: req.body.course || req.body.interestedCourse,
      courseId: req.body.courseId || null,
      specialization: req.body.specialization || "",
      batchTime: req.body.batchTime || req.body.preferredBatch,
      facultyAllot: req.body.facultyAllot || "Not Allotted",
      admissionYear: req.body.admissionYear || new Date().getFullYear(),
      cast: req.body.cast || "",
      category: req.body.category || "", 
      speciallyAbled: req.body.speciallyAbled || false,
      source: req.body.source || "website",
      referenceName: req.body.referenceName || "",
      referenceContact: req.body.referenceContact || "",
      referenceRelation: req.body.referenceRelation || "",
      totalFees: req.body.totalFees || 0,
      paidFees: req.body.paidFees || 0,
      balanceFees: req.body.balanceFees || 0,
      nextInstallmentDate: req.body.nextInstallmentDate || null,
      status: req.body.status || "admitted", // Changed to "admitted"
      isAutoConvertedToStudent: false, // ← CRITICAL: Add this!
      priority: req.body.priority || "medium",
      remarks: req.body.remarks || "",
      enquiryNo: req.body.enquiryNo || null,
      enquiryId: req.body.enquiryId || null,
      createdBy: req.user ? req.user.id : null,
      isActive: req.body.isActive !== undefined ? req.body.isActive : true,
      hasScholarship: hasScholarship,
scholarship: hasScholarship && scholarshipBody
  ? {
      applied:            true,
      scholarshipId:      scholarshipBody.scholarshipId || null,
      scholarshipName:    scholarshipBody.scholarshipName || "",
      scholarshipCode:    scholarshipBody.scholarshipCode || "",
      percent:            scholarshipBody.percent || 0,
      type:               scholarshipBody.type || "percentage",
      originalTotalFee:   scholarshipBody.originalTotalFee || 0,
      originalMonthlyFee: scholarshipBody.originalMonthlyFee || 0,
      scholarshipValue:   scholarshipBody.scholarshipValue || 0,
      finalTotalFee:      scholarshipBody.finalTotalFee || 0,
      finalMonthlyFee:    scholarshipBody.finalMonthlyFee || 0,
      documents:          scholarshipBody.documents || [],
    }
  : null,

    photo: photoUrl,
    };

    console.log("📝 Admission Data being saved:", admissionData);

    // Create admission
    const admission = await Admission.create(admissionData);

    // Update enquiry if created from enquiry
    if (req.body.enquiryNo) {
      await Enquiry.findOneAndUpdate(
        { enquiryNo: req.body.enquiryNo },
        {
          status: "converted",
          convertedToAdmission: true,
          admissionId: admission._id,
        }
      );
    }

    // 🔥 Respond immediately — student/user-account/batch setup runs after this
    res.status(201).json({
      success: true,
      message: "Admission created successfully. Student account is being set up.",
      data: admission,
    });

    // 🔥🔥🔥 AUTO STUDENT CREATION — fire-and-forget, after response 🔥🔥🔥
    if (admission.status === "admitted" || admission.status === "approved") {
      autoCreateStudentFromAdmission(admission, req.user)
        .then(() => {
          console.log(`✅ AUTO: Student created for admission: ${admission.admissionNo}`);
        })
        .catch((studentError) => {
          console.error("❌ Auto student creation failed:", studentError.message);
        });
    } else {
      console.log(`⚠️ Skipping auto-creation: Admission status is ${admission.status}`);
    }
  } catch (error) {
    console.error("❌ Create admission error:", error);

    if (error.name === "ValidationError") {
      console.error("Validation errors:", error.errors);
      return res.status(400).json({
        success: false,
        message: "Validation Error",
        errors: error.errors,
      });
    }

    res.status(500).json({
      success: false,
      message: error.message || "Failed to create admission",
      error: error.message,
    });
  }
};

// @desc    Update admission (WITH AUTO STUDENT CREATION ON STATUS CHANGE)
// @route   PUT /api/admissions/:id
// @access  Private (Admin, Front Office)
// admissionController.js — updateAdmission — replace the current handler body:

exports.updateAdmission = async (req, res) => {
  try {
    // ── Parse FormData strings ──────────────────────────────────────
    if (typeof req.body.scholarship === "string") {
      try { req.body.scholarship = JSON.parse(req.body.scholarship); }
      catch (e) { req.body.scholarship = undefined; }
    }
    if (typeof req.body.hasScholarship === "string") {
      req.body.hasScholarship = req.body.hasScholarship === "true";
    }

    // ── FIX: parse feeSchedule if sent as JSON string via FormData ──
    if (typeof req.body.feeSchedule === "string") {
      try { req.body.feeSchedule = JSON.parse(req.body.feeSchedule); }
      catch (e) { req.body.feeSchedule = undefined; }
    }

    console.log("🔍 BACKEND feeSchedule received:", req.body.feeSchedule
  ? `${req.body.feeSchedule.length} months, first fee: ₹${req.body.feeSchedule[0]?.monthlyFee}`
  : "NOT RECEIVED"
);
console.log("🔍 BACKEND totalFees received:", req.body.totalFees);

    const admission = await Admission.findById(req.params.id);
    if (!admission) {
      return res.status(404).json({ success: false, message: "Admission not found" });
    }

    const oldStatus = admission.status;

    // Block emails that already belong to another login account
    const loginEmail = req.body.email?.toLowerCase().trim();
    if (loginEmail && loginEmail !== (admission.email || "").toLowerCase().trim()) {
      const User = require("../models/user");
      const linked = await Student.findOne({ admissionId: admission._id });
      const owner = await User.findOne({ email: loginEmail });
      if (owner && (!linked || owner.studentId !== linked.studentId)) {
        return res.status(400).json({
          success: false,
          message: `${loginEmail} is already used by another account. Use a different email.`,
        });
      }
    }

    // ── Handle photo upload ─────────────────────────────────────────
    if (req.file) {
      const { uploadToCloudinary } = require("../config/cloudinary");
      const result = await uploadToCloudinary(req.file.buffer);
      req.body.photo = result.secure_url;
    }

    // ── Clean bodyToApply ───────────────────────────────────────────
    const bodyToApply = { ...req.body };
    if (bodyToApply.scholarship === null || bodyToApply.scholarship === undefined) {
      delete bodyToApply.scholarship;
    }
    if (bodyToApply.hasScholarship === false) {
      admission.set("scholarship", null);
    }

    if (!bodyToApply.email?.trim()) {
      bodyToApply.email = "";
    }

    if (bodyToApply.yearOfPassing === "" || bodyToApply.yearOfPassing === "null") {
      bodyToApply.yearOfPassing = null;
    }

    Object.assign(admission, bodyToApply);

    // ── Force feeSchedule replacement (Object.assign alone isn't reliable for arrays) ──
    if (bodyToApply.feeSchedule && Array.isArray(bodyToApply.feeSchedule)) {
      admission.feeSchedule = bodyToApply.feeSchedule;
      admission.markModified("feeSchedule");
      console.log(`✅ Admission feeSchedule replaced: ${bodyToApply.feeSchedule.length} months`);
    }

    if (!admission.email?.trim()) {
      admission.email = "";
    }

    await admission.save();

    // ── SYNC STUDENT ────────────────────────────────────────────────
    try {
      const student = await Student.findOne({ admissionId: admission._id });
      if (student) {
        student.fullName       = admission.fullName;
        student.dateOfBirth    = admission.dateOfBirth;
        student.admissionDate  = admission.admissionDate;
        student.gender         = admission.gender;
        student.fatherName     = admission.fatherName;
        student.motherName     = admission.motherName;
        student.email = (admission.email && admission.email.trim())
          ? admission.email.trim()
          : `${student.studentId.toLowerCase()}@student.lms`;
        student.mobileNumber   = admission.mobileNumber;
        student.whatsappNumber = admission.whatsappNumber;
        student.fatherNumber   = admission.fatherNumber;
        student.motherNumber   = admission.motherNumber;
        student.aadharNumber   = admission.aadharNumber;
        student.address        = admission.address;
        student.city           = admission.city;
        student.state          = admission.state;
        student.pincode        = admission.pincode;
        student.course         = admission.course;
        student.courseCode     = admission.courseId || student.courseCode;
        student.batchTime      = admission.batchTime;
        student.facultyAllot   = admission.facultyAllot;
        student.cast           = admission.cast;
        student.category       = admission.category;
        student.place          = admission.place;
        student.speciallyAbled = admission.speciallyAbled;
        student.remarks        = admission.remarks;

        if (admission.photo) {
          student.photo = admission.photo;
        }

        // ── Sync fee schedule when course changed ───────────────────
        if (
          bodyToApply.feeSchedule &&
          Array.isArray(bodyToApply.feeSchedule) &&
          bodyToApply.feeSchedule.length > 0
        ) {
          student.feeSchedule    = bodyToApply.feeSchedule;
          student.totalCourseFee = bodyToApply.totalFees ||
            bodyToApply.feeSchedule.reduce((s, f) => s + (f.totalFee || 0), 0);
          student.balanceAmount  = student.totalCourseFee - (student.paidAmount || 0);
          student.monthlyFee     = bodyToApply.feeSchedule.find(f => !f.isExamMonth)?.monthlyFee
                                   || bodyToApply.feeSchedule[0]?.monthlyFee
                                   || student.monthlyFee;
          student.markModified("feeSchedule");
          console.log(`✅ Student feeSchedule replaced: ${student.feeSchedule.length} months`);
        }
        // ───────────────────────────────────────────────────────────

        // ── Scholarship overrides fee values if applicable ──────────
        // NOTE: this runs AFTER feeSchedule sync intentionally —
        // scholarship adjusts totalCourseFee/monthlyFee on top
        if (admission.hasScholarship && admission.scholarship) {
          student.hasScholarship = true;
          student.scholarship    = admission.scholarship;
          student.totalCourseFee = admission.scholarship.finalTotalFee  || student.totalCourseFee;
          student.monthlyFee     = admission.scholarship.finalMonthlyFee || student.monthlyFee;
          student.balanceAmount  = student.totalCourseFee - (student.paidAmount || 0);
        }

        await student.save();
        console.log(`✅ Student ${student.studentId} synced with admission`);

        try {
          const User = require("../models/user");
          const userAccount = await User.findOne({ studentId: student.studentId });
          if (userAccount) {
            const newEmail = (admission.email && admission.email.trim())
              ? admission.email.trim()
              : `${student.studentId.toLowerCase()}@student.lms`;

            const emailTaken = await User.findOne({
              email: newEmail,
              _id: { $ne: userAccount._id }
            });

            if (!emailTaken) {
              userAccount.email = newEmail;
              student.email     = newEmail;
            } else {
              console.log(`⚠️ Email ${newEmail} already taken, skipping email update`);
            }

            userAccount.fullName = student.fullName;
            userAccount.name     = student.fullName;
            await userAccount.save();
            await student.save();
            console.log(`✅ User account synced for ${student.studentId} → ${newEmail}`);
          } else {
            // No login yet (skipped at admission time): create it now
            await createStudentUserAccount(student);
          }
        } catch (userSyncError) {
          console.error("⚠️ User sync failed:", userSyncError.message);
        }

      } // ← closes if (student)
    } catch (syncError) {
      console.error("⚠️ Student sync failed:", syncError.message);
    }
    // ── end SYNC STUDENT ────────────────────────────────────────────

    // ── Auto-create student if status changed ───────────────────────
    if (
      oldStatus !== "approved" && oldStatus !== "admitted" &&
      (admission.status === "approved" || admission.status === "admitted")
    ) {
      try {
        const existingStudent = await Student.findOne({ admissionId: admission._id });
        if (!existingStudent) {
          await autoCreateStudentFromAdmission(admission, req.user);
        }
      } catch (studentError) {
        console.error("❌ Auto student creation failed:", studentError.message);
      }
    }

    res.json({ success: true, message: "Admission updated successfully", data: admission });

  } catch (error) {
    console.error("Update admission error:", error);
    if (error.name === "ValidationError") {
      return res.status(400).json({ success: false, message: "Validation Error", errors: error.errors });
    }
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Bulk delete admissions (+ linked students, users, batch assignments)
// @route   DELETE /api/admissions/bulk-delete
// @access  Private (Admin)
exports.bulkDeleteAdmissions = async (req, res) => {
  try {
    const { ids } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({
        success: false,
        message: "ids array is required",
      });
    }

    const User = require("../models/user");
    const TeacherBatch = require("../models/TeacherBatch");

    // Find all linked students for these admissions
    const students = await Student.find({ admissionId: { $in: ids } });
    const studentIds = students.map((s) => s._id);
    const studentCodeIds = students.map((s) => s.studentId);

    if (studentIds.length > 0) {
      // Delete linked login accounts
      await User.deleteMany({ studentId: { $in: studentCodeIds } });

      // Remove from any TeacherBatch assignments
      await TeacherBatch.updateMany(
        { "assignedStudents.student": { $in: studentIds } },
        { $pull: { assignedStudents: { student: { $in: studentIds } } } }
      );

      // Delete student documents
      await Student.deleteMany({ _id: { $in: studentIds } });
    }

    // Delete the admissions themselves
    const result = await Admission.deleteMany({ _id: { $in: ids } });

    res.json({
      success: true,
      message: `${result.deletedCount} admission(s) deleted successfully`,
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("Bulk delete admissions error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Delete admission
// @route   DELETE /api/admissions/:id
// @access  Private (Admin)
exports.deleteAdmission = async (req, res) => {
  try {
    const admission = await Admission.findById(req.params.id);

    if (!admission) {
      return res.status(404).json({
        success: false,
        message: "Admission not found",
      });
    }

    // Find associated student BEFORE deleting anything
    const student = await Student.findOne({ admissionId: admission._id });

    if (student) {
      const User = require("../models/user");
      const TeacherBatch = require("../models/TeacherBatch");

      // 🔥 Delete linked login account
      const deletedUser = await User.deleteOne({ studentId: student.studentId });
      console.log(`🗑️ Deleted User account for studentId ${student.studentId}:`, deletedUser.deletedCount);

      // 🔥 Also remove from any TeacherBatch (cleanup leftover batch assignments)
      await TeacherBatch.updateMany(
        { "assignedStudents.student": student._id },
        { $pull: { assignedStudents: { student: student._id } } }
      );

      // Delete the student document
      await Student.deleteOne({ _id: student._id });
    }

    await admission.deleteOne();

    res.json({
      success: true,
      message: "Admission, student, linked login account, and batch assignment deleted successfully",
    });
  } catch (error) {
    console.error("Delete admission error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Update admission status (WITH AUTO STUDENT CREATION)
// @route   PUT /api/admissions/:id/status
// @access  Private (Admin, Front Office)
exports.updateStatus = async (req, res) => {
  try {
    const { status } = req.body;

    const admission = await Admission.findById(req.params.id);

    if (!admission) {
      return res.status(404).json({
        success: false,
        message: "Admission not found",
      });
    }

    const oldStatus = admission.status;

    // Update status
    admission.status = status;
    await admission.save();

    // 🔥 AUTO CREATE STUDENT if status changed to approved/admitted
    if (
      (admission.status === "approved" || admission.status === "admitted") &&
      !admission.isAutoConvertedToStudent
    ) {
      try {
        const existingStudent = await Student.findOne({
          admissionId: admission._id,
        });
        if (!existingStudent) {
          await autoCreateStudentFromAdmission(admission, req.user);
          console.log(
            `✅ AUTO: Student created after status update: ${admission.admissionNo}`
          );
        }
      } catch (studentError) {
        console.error("❌ Auto student creation failed:", studentError.message);
      }
    }

    res.json({
      success: true,
      message: "Admission status updated successfully",
      data: admission,
    });
  } catch (error) {
    console.error("Update status error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Get approved admissions
// @route   GET /api/admissions/approved
// @access  Private (Admin, Front Office)
exports.getApprovedAdmissions = async (req, res) => {
  try {
    console.log("📋 GET /api/admissions/approved called");

    const admissions = await Admission.find({
      status: "approved",
      isActive: true,
    })
      .sort({ admissionDate: -1 })
      .select(
        "_id admissionNo fullName course admissionDate totalFees paidFees balanceFees mobileNumber email batchTime facultyAllot aadharNumber fatherName motherName address"
      );

    console.log(`✅ Found ${admissions.length} approved admissions`);

    res.json({
      success: true,
      count: admissions.length,
      data: admissions,
    });
  } catch (error) {
    console.error("Get approved admissions error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Check which admissions are already converted to students
// @route   POST /api/admissions/check-bulk-conversion
// @access  Private (Admin, Front Office)
exports.checkBulkConversion = async (req, res) => {
  try {
    console.log("🔍 POST /api/admissions/check-bulk-conversion called");
    const { admissionIds } = req.body;

    if (!admissionIds || !Array.isArray(admissionIds)) {
      return res.status(400).json({
        success: false,
        message: "Please provide admissionIds array",
      });
    }

    const results = [];

    for (const admissionId of admissionIds) {
      try {
        const student = await Student.findOne({ admissionId: admissionId });

        results.push({
          admissionId: admissionId,
          isConverted: !!student,
          studentId: student ? student._id : null,
          studentCode: student ? student.studentId : null,
        });
      } catch (error) {
        results.push({
          admissionId: admissionId,
          isConverted: false,
          error: error.message,
        });
      }
    }

    res.json({
      success: true,
      data: results,
    });
  } catch (error) {
    console.error("Check bulk conversion error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Update admission fees (SYNC WITH STUDENT)
// @route   PUT /api/admissions/:id/fees
// @access  Private (Admin, Accountant)
exports.updateFees = async (req, res) => {
  try {
    const admission = await Admission.findByIdAndUpdate(
      req.params.id,
      {
        totalFees: req.body.totalFees,
        paidFees: req.body.paidFees,
        balanceFees: req.body.balanceFees,
        nextInstallmentDate: req.body.nextInstallmentDate,
      },
      { new: true, runValidators: true }
    );

    if (!admission) {
      return res.status(404).json({
        success: false,
        message: "Admission not found",
      });
    }

    // Sync with student if exists
    const student = await Student.findOne({ admissionId: admission._id });
    if (student) {
      student.totalCourseFee = admission.totalFees;
      student.paidAmount = admission.paidFees;
      student.balanceAmount = admission.balanceFees;
      await student.save();
    }

    res.json({
      success: true,
      message: "Admission fees updated successfully",
      data: admission,
    });
  } catch (error) {
    console.error("Update fees error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Get dashboard statistics
// @route   GET /api/admissions/stats/dashboard
// @access  Private (Admin, Front Office, Accountant)
exports.getDashboardStats = async (req, res) => {
  try {
    const ACTIVE_STATUSES = ["admitted", "confirmed", "pending", "provisional", "new", "under_process", "approved"];

    const totalAdmissions = await Admission.countDocuments({ status: { $in: ACTIVE_STATUSES } });
    const facultyAllotted = await Admission.countDocuments({
      status: { $in: ACTIVE_STATUSES },
      facultyAllot: { $ne: "Not Allotted" },
    });
    const activeStudents = await Admission.countDocuments({
      status: { $in: ["admitted", "confirmed"] },
    });

    const courseStats = await Admission.aggregate([
      { $match: { status: { $in: ACTIVE_STATUSES } } },
      { $group: { _id: "$course", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]);

    res.json({
      success: true,
      data: {
        totalAdmissions,
        facultyAllotted,
        activeStudents,
        differentCourses: courseStats.length,
        courseStats,
      },
    });
  } catch (error) {
    console.error("Dashboard stats error:", error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Export admission as PDF
// @route   GET /api/admissions/:id/export
// @access  Private (Admin, Front Office, Accountant)
exports.exportAdmission = async (req, res) => {
  try {
    const { id } = req.params;

    const admission = await Admission.findById(id);

    if (!admission) {
      return res.status(404).json({
        success: false,
        message: "Admission not found",
      });
    }

    res.json({
      success: true,
      message: "PDF export functionality coming soon",
      data: admission,
    });
  } catch (error) {
    console.error("Export admission error:", error);
    res.status(500).json({
      success: false,
      message: "Server error while exporting admission",
      error: error.message,
    });
  }
};

// @desc    Get admission activities
// @route   GET /api/admissions/:id/activities
// @access  Private (Admin, Front Office, Accountant)
exports.getAdmissionActivities = async (req, res) => {
  try {
    const admission = await Admission.findById(req.params.id);

    if (!admission) {
      return res.status(404).json({
        success: false,
        message: "Admission not found",
      });
    }

    const defaultActivities = [
      {
        id: 1,
        action: "Admission Created",
        by: admission.createdBy || "System",
        date: admission.createdAt,
        notes: "Admission record created successfully",
      },
    ];

    const activities = admission.activities || defaultActivities;

    if (admission.updatedAt && admission.updatedAt !== admission.createdAt) {
      activities.push({
        id: 2,
        action: "Admission Updated",
        by: "System",
        date: admission.updatedAt,
        notes: "Admission details were modified",
      });
    }

    if (admission.paidFees > 0) {
      activities.push({
        id: 3,
        action: "Fee Payment",
        by: "Accountant",
        date: admission.updatedAt || new Date(),
        notes: `₹${admission.paidFees} paid. Remaining balance: ₹${admission.balanceFees}`,
      });
    }

    res.json({
      success: true,
      data: activities,
    });
  } catch (error) {
    console.error("Get admission activities error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};



// ============================================
// CHECK FEE ELIGIBILITY FOR COMPLETION
// ============================================
const checkFeeEligibilityForCompletion = (student, courseType = "primary") => {
  const pendingMonths = [];

  let schedule;
  if (courseType === "primary") {
    schedule = student.feeSchedule || [];
  } else {
    const ac = student.additionalCourses.id(courseType);
    schedule = ac ? ac.feeSchedule || [] : [];
  }

  for (const fee of schedule) {
    if (fee.status === "suspended") continue; // suspended months don't block completion

    if (fee.status !== "paid") {
      pendingMonths.push({
        month: fee.month || `Month ${fee.monthNumber}`,
        monthNumber: fee.monthNumber,
        isExamMonth: fee.isExamMonth || false,
        balanceAmount: fee.balanceAmount || 0,
        type: fee.isExamMonth ? "Exam Fee" : "Monthly Fee",
      });
    }
  }

  return {
    eligible: pendingMonths.length === 0,
    pendingMonths,
  };
};

// ============================================
// CHECK EXAM ATTEMPT ELIGIBILITY FOR COMPLETION
// (separate from fee — checks actual paper attempt via TestSubmission)
// ============================================
const checkExamEligibilityForCompletion = async (student, courseType = "primary") => {
  const pendingExams = [];

  let courseRef, admissionDateForCheck, courseIdForSubmissions;

  if (courseType === "primary") {
    courseRef = student.courseCode;
    admissionDateForCheck = student.admissionDate;
    courseIdForSubmissions = student.courseCode?._id;
  } else {
    const ac = student.additionalCourses.id(courseType);
    if (!ac) return { eligible: true, pendingExams };
    const Course = require("../models/Course");
    courseRef = await Course.findById(ac.courseId).select("examMonths").lean();
    admissionDateForCheck = ac.startDate || student.admissionDate;
    courseIdForSubmissions = ac.courseId;
  }

  if (!courseRef?.examMonths || !admissionDateForCheck) {
    return { eligible: true, pendingExams };
  }

  const examMonths = courseRef.examMonths
    .split(",")
    .map((m) => parseInt(m.trim()))
    .filter((m) => !isNaN(m));

  if (examMonths.length === 0) {
    return { eligible: true, pendingExams };
  }

  const submissions = await TestSubmission.find({
    studentId: student._id,
    courseId: courseIdForSubmissions,
  })
    .select("testId submittedAt")
    .sort({ submittedAt: 1 })
    .lean();

  const testIds = [...new Set(submissions.map((s) => s.testId?.toString()).filter(Boolean))];
  const relatedTests = await Test.find({ _id: { $in: testIds } })
    .select("examMode selectedSemesters")
    .lean();
  const testInfoMap = {};
  relatedTests.forEach((t) => {
    testInfoMap[t._id.toString()] = t;
  });

  const submissionByExamIndex = {};
  submissions.forEach((sub) => {
    const test = testInfoMap[sub.testId?.toString()];
    if (!test || test.examMode !== "semester") return;
    const semMatch = test.selectedSemesters?.[0]?.match(/\d+/);
    const semesterNumber = semMatch ? parseInt(semMatch[0]) : null;
    if (!semesterNumber) return;
    submissionByExamIndex[semesterNumber - 1] = sub;
  });

  const startDate = new Date(admissionDateForCheck);

  examMonths.forEach((monthNum, index) => {
    const isCompleted = !!submissionByExamIndex[index];
    if (isCompleted) return; // paper de diya, no block

    const examDate = new Date(startDate);
    examDate.setMonth(startDate.getMonth() + monthNum - 1);
    examDate.setDate(15);

    // ── No date gating: for Mark Complete, ANY exam without a
    // matching submission blocks completion — regardless of whether
    // its scheduled date has arrived yet. ──
    pendingExams.push({
      examNumber: index + 1,
      month: `Month ${monthNum}`,
      type: "Exam Not Attempted",
      examDate: examDate.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
    });
  });

  return {
    eligible: pendingExams.length === 0,
    pendingExams,
  };
};

// ============================================
// 🎓 CERTIFICATE NUMBER — auto-generated, random, starts near 1000,
// guaranteed unique forever (DB unique index backs this up).
// ============================================
const generateUniqueCertificateNo = async () => {
  let certNo;
  let taken = true;
  let attempts = 0;

  // First try a tight 1000-9999 range (matches "starting from 1000" ask)
  while (taken && attempts < 30) {
    certNo = 1000 + Math.floor(Math.random() * 9000);
    taken = await Admission.exists({ certificateNo: certNo });
    attempts++;
  }

  // Extremely unlikely fallback once the 1000-9999 range is nearly full
  while (taken) {
    certNo = 1000 + Math.floor(Math.random() * 900000);
    taken = await Admission.exists({ certificateNo: certNo });
  }

  return certNo;
};

// @desc    Get this admission's certificate number, generating one on first call
// @route   GET /api/admissions/:id/certificate-no
// @access  Private (Admin, Front Office)
exports.getOrCreateCertificateNo = async (req, res) => {
  try {
    const admission = await Admission.findById(req.params.id);
    if (!admission) {
      return res.status(404).json({ success: false, message: "Admission not found" });
    }

    if (admission.certificateNo) {
      return res.json({ success: true, certificateNo: admission.certificateNo });
    }

    const certificateNo = await generateUniqueCertificateNo();
    admission.certificateNo = certificateNo;
    await admission.save();

    res.json({ success: true, certificateNo });
  } catch (error) {
    console.error("Get/create certificate number error:", error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};



// ============================================
// 🔥🔥🔥 AUTO STUDENT CREATION FUNCTION 🔥🔥🔥
// ============================================

const autoCreateStudentFromAdmission = async (admission, user) => {
  try {
    console.log(`🔄 AUTO: Creating student for admission ${admission.admissionNo}`);

    // Check if already converted
    if (admission.isAutoConvertedToStudent) {
      console.log(`✅ Already converted: ${admission.studentId}`);
      return;
    }

    // Check if student already exists
    const existingStudent = await Student.findOne({ admissionId: admission._id });
    if (existingStudent) {
      console.log(`✅ Student already exists: ${existingStudent.studentId}`);
      admission.isAutoConvertedToStudent = true;
      admission.studentId = existingStudent.studentId;
      admission.convertedAt = new Date();
      await admission.save();
      try {
        await assignStudentToFacultyBatch(existingStudent);
      } catch (assignError) {
        console.error("Failed to assign existing student to faculty batch:", assignError);
      }
      return existingStudent;
    }

    // Get course details
    const course = await Course.findOne({ courseFullName: admission.course });
    if (!course) {
      console.error(`❌ Course not found: ${admission.course}`);
      throw new Error(`Course not found: ${admission.course}`);
    }

    // ========== SCHOLARSHIP CHECK ==========
    const hasScholarship = admission.hasScholarship || false;
    let finalTotalFee = 0;
    let finalMonthlyFee = 0;
    let scholarshipData = null;

    if (hasScholarship && admission.scholarship) {
      scholarshipData = admission.scholarship;
      finalTotalFee   = scholarshipData.finalTotalFee   || 0;
      finalMonthlyFee = scholarshipData.finalMonthlyFee || 0;

      // Fallback: recalculate if values somehow missing
      if (!finalMonthlyFee || !finalTotalFee) {
        const durationMatch = course.duration?.toString().match(/\d+/);
        const dur = durationMatch ? parseInt(durationMatch[0]) : 12;
        const examCount = course.examMonths
          ? course.examMonths.split(",").length : 0;
        const origTotal =
          (course.admissionFee  || 0) +
          (course.monthlyFee    || 0) * dur +
          (course.examFee       || 0) * examCount +
          (course.otherCharges  || 0);
        const pct = scholarshipData.percent || 0;
        finalMonthlyFee = (course.monthlyFee || 0) * (1 - pct / 100);
        finalTotalFee   = origTotal * (1 - pct / 100);
      }

      console.log(`🎓 Scholarship applied:`);
      console.log(`   Percent:       ${scholarshipData.percent}%`);
      console.log(`   Final Monthly: ₹${finalMonthlyFee}`);  // ✅ 833.33
      console.log(`   Final Total:   ₹${finalTotalFee}`);    // ✅ 12500

    } else {
      // Regular fee calculation
      const durationMatch = course.duration?.toString().match(/\d+/);
      const dur = durationMatch ? parseInt(durationMatch[0]) : 12;
      const examCount = course.examMonths
        ? course.examMonths.split(",").length : 0;
      finalTotalFee =
        (course.admissionFee  || 0) +
        (course.monthlyFee    || 0) * dur +
        (course.examFee       || 0) * examCount +
        (course.otherCharges  || 0);
      finalMonthlyFee = course.monthlyFee || 0;

      console.log(`💰 Regular fees: Monthly ₹${finalMonthlyFee} | Total ₹${finalTotalFee}`);
    }
    // ========================================

    // Create student data
    const studentData = {
      admissionId:       admission._id,
      admissionNo:       admission.admissionNo,
      fullName:          admission.fullName,
      dateOfBirth:       admission.dateOfBirth,
      gender:            admission.gender,
      email: (admission.email && admission.email.trim())
  ? admission.email.trim()
  : `${admission.fullName.replace(/\s+/g, ".").toLowerCase()}@student.lms`,
      mobileNumber:      admission.mobileNumber,
      whatsappNumber:    admission.whatsappNumber,
      fatherName:        admission.fatherName,
      fatherNumber:      admission.fatherNumber,
      motherName:        admission.motherName,
      motherNumber:      admission.motherNumber,
      address:           admission.address,
      city:              admission.city,
      state:             admission.state,
      pincode:           admission.pincode,
      aadharNumber:      admission.aadharNumber || "NOT_PROVIDED",
      course:            admission.course,
      courseCode:        course._id,
      specialization:    admission.specialization || "General",
      batchTime:         admission.batchTime || "Morning",
      facultyAllot:      admission.facultyAllot || "Not Allotted",
      admissionDate:     admission.admissionDate || new Date(),
      admissionYear:     admission.admissionYear || new Date().getFullYear(),
      lastQualification: admission.lastQualification || "12th",
      percentage:        admission.percentage || "75",
      yearOfPassing:     admission.yearOfPassing || "2024",
      schoolCollege:     admission.schoolCollege || "Local School",
      cast:              admission.cast || "General",
      speciallyAbled:    admission.speciallyAbled || false,
      status:            "active",
      isActive:          true,
      createdBy:         user ? user.id : null,
      photo: admission.photo || "/default-avatar.png",

      // ✅ FEES — always use final (discounted if scholarship) values
      totalCourseFee: finalTotalFee,
      monthlyFee:     finalMonthlyFee,   // ← 833.33 for 50% scholarship ✅
      examFee:        course.examFee     || 0,
      admissionFee:   course.admissionFee || 0,
      otherCharges:   course.otherCharges || 0,
      paidAmount:     admission.paidFees  || 0,
      balanceAmount:  finalTotalFee - (admission.paidFees || 0),

      // ✅ SCHOLARSHIP DATA stored on student
      hasScholarship: hasScholarship,
      scholarship:    scholarshipData,
    };

    // ✅ FEE SCHEDULE — use scholarship generator if applicable
    const courseWithDiscount = hasScholarship
  ? { ...course.toObject(), monthlyFee: finalMonthlyFee }  // finalMonthlyFee = 1250 ✅
  : course.toObject();

studentData.feeSchedule = generateFeeSchedule(courseWithDiscount, studentData.admissionDate);
// No need for generateFeeScheduleWithScholarship at all!

    // Create and save student
    const student = new Student(studentData);
    const savedStudent = await student.save();

    // These two are independent of each other — run in parallel instead of sequentially
    await Promise.all([
      createStudentUserAccount(savedStudent),
      assignStudentToFacultyBatch(savedStudent).catch((assignError) => {
        console.error("Failed to assign student to faculty batch:", assignError);
      }),
    ]);

    // Update admission tracking
    admission.isAutoConvertedToStudent = true;
    admission.studentId = savedStudent.studentId;
    admission.convertedAt = new Date();
    await admission.save();

    console.log(`✅ AUTO SUCCESS: Created student ${savedStudent.studentId} for admission ${admission.admissionNo}`);
    return savedStudent;

  } catch (error) {
    console.error(`❌ AUTO FAILED for admission ${admission.admissionNo}:`, error);
    throw error;
  }
};

// ============================================
// 🔥 STUDENT-FACULTY-BATCH ASSIGNMENT FUNCTION
// ============================================

// ============================================
// 🔥 ULTRA DEBUG - STUDENT-FACULTY-BATCH ASSIGNMENT
// ============================================

// ============================================
// 🔥 FIXED: STUDENT-FACULTY-BATCH ASSIGNMENT WITH SYNC
// ============================================

const assignStudentToFacultyBatch = async (student) => {
  try {
    console.log(`🎯 Assigning student ${student.studentId} to faculty-batch...`);
    
    if (!student.facultyAllot || student.facultyAllot === "Not Allotted") {
      console.log(`⚠️ Skipping: No faculty allotted for student ${student.studentId}`);
      return;
    }
    
    // 1. Get faculty by name
    const Faculty = require("../models/Faculty");
    const faculty = await Faculty.findOne({
      facultyName: student.facultyAllot,
      isActive: true
    });
    
    if (!faculty) {
      console.error(`❌ Faculty not found: ${student.facultyAllot}`);
      return;
    }
    
    // 2. Get faculty's user account
    const User = require("../models/user");
    let user = await User.findOne({
      facultyId: faculty._id,
      role: "instructor"
    });
    
    if (!user) {
      console.log(`⚠️ User not found by facultyId, trying email: ${faculty.email}`);
      user = await User.findOne({ email: faculty.email.toLowerCase() });
      
      if (user) {
        console.log(`✅ Found user by email, repairing facultyId link`);
        user.facultyId = faculty._id;
        await user.save();
      } else {
        console.error(`❌ No user found for faculty: ${faculty.facultyName}`);
        return;
      }
    }
    
    // 3. Get batch by timing — 3 fallback levels
    const { Batch } = require("../models/Setup");

    // Step 3a: exact displayName match
    let batch = await Batch.findOne({
      $or: [
        { displayName: student.batchTime },
        { displayName: { $regex: student.batchTime, $options: "i" } }
      ]
    });

    // Step 3b: batchName match
    if (!batch) {
      batch = await Batch.findOne({
        batchName: { $regex: student.batchTime, $options: "i" }
      });
    }

    // Step 3c: parse AM/PM string → 24h → match startTime/endTime
    if (!batch) {
      const to24h = (str) => {
        if (!str) return null;
        const matches = [...str.matchAll(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/gi)];
        if (matches.length < 2) return null;
        return matches.slice(0, 2).map(m => {
          let h = parseInt(m[1]);
          const min = (m[2] || '00').padStart(2, '0');
          const p = m[3].toLowerCase();
          if (p === 'pm' && h !== 12) h += 12;
          if (p === 'am' && h === 12) h = 0;
          return `${String(h).padStart(2, '0')}:${min}`;
        });
      };

      const times = to24h(student.batchTime);
      if (times) {
        batch = await Batch.findOne({ startTime: times[0], endTime: times[1] });
        if (batch) console.log(`✅ Matched batch by parsed time: ${batch.batchName}`);
      }
    }

    if (!batch) {
      console.error(`❌ Batch not found for timing: "${student.batchTime}"`);
      return;
    }
    
    // 4. Sync student's batchTime to exact batch displayName
    if (student.batchTime !== batch.displayName) {
      console.log(`🔄 Syncing student batchTime: "${student.batchTime}" → "${batch.displayName}"`);
      student.batchTime = batch.displayName;
      await student.save();
    }
    
    // 5. Find or create TeacherBatch
    const TeacherBatch = require("../models/TeacherBatch");
    
    await TeacherBatch.updateMany(
      {
        "assignedStudents.student": student._id,
        $or: [
          { teacher: { $ne: user._id } },
          { batch: { $ne: batch._id } },
        ],
      },
      { $pull: { assignedStudents: { student: student._id } } }
    );
    
    let teacherBatch = await TeacherBatch.findOne({
      teacher: user._id,
      batch: batch._id,
      isActive: true
    });
    
    if (!teacherBatch) {
      teacherBatch = new TeacherBatch({
        teacher: user._id,
        batch: batch._id,
        assignedStudents: [{
          student: student._id,
          assignedDate: new Date(),
          isActive: true
        }],
        isActive: true,
        roomNumber: "Default",
        subject: faculty.courseAssigned || "General"
      });
      await teacherBatch.save();
      console.log(`✅ Created new TeacherBatch for ${faculty.facultyName}`);
    } else {
      const alreadyAssigned = teacherBatch.assignedStudents.some(
        s => s.student.toString() === student._id.toString()
      );
      if (!alreadyAssigned) {
        teacherBatch.assignedStudents.push({
          student: student._id,
          assignedDate: new Date(),
          isActive: true
        });
        await teacherBatch.save();
        console.log(`✅ Added student to existing TeacherBatch`);
      }
    }
    
    // Final verification
    // Sync check using values already in memory — no re-query needed
    if (student.facultyAllot !== faculty.facultyName) {
      student.facultyAllot = faculty.facultyName;
      await student.save();
    }
    if (student.batchTime !== batch.displayName) {
      student.batchTime = batch.displayName;
      await student.save();
    }
    console.log(`✅ VERIFIED: Student ${student.studentId} → Faculty: ${faculty.facultyName}, Batch: ${batch.displayName}`);
    
  } catch (error) {
    console.error("❌ Error in assignStudentToFacultyBatch:", error);
  }
};

// Helper function for fee schedule
const generateFeeScheduleForStudent = (course, startDate) => {
  try {
    console.log("💰 Generating fee schedule...");

    const feeSchedule = [];
    const start = new Date(startDate || new Date());

    const durationMatch = course.duration?.match(/\d+/);
    const durationMonths = durationMatch ? parseInt(durationMatch[0]) : 12;

    let examMonths = [];
    if (course.examMonths && course.examMonths.trim() !== "") {
      examMonths = course.examMonths
        .split(",")
        .map((m) => parseInt(m.trim()))
        .filter((m) => !isNaN(m));
    }

    for (let month = 1; month <= durationMonths; month++) {
      const dueDate = new Date(start);
      dueDate.setMonth(start.getMonth() + month - 1);
      dueDate.setDate(5);

      const isExamMonth = examMonths.includes(month);
      const totalAmount =
        (course.monthlyFee || 0) + (isExamMonth ? course.examFee || 0 : 0);

      feeSchedule.push({
        month: `Month ${month}`,
        monthNumber: month,
        amount: course.monthlyFee || 0,
        dueDate: dueDate,
        status: "pending",
        isExamMonth: isExamMonth,
        examFee: isExamMonth ? course.examFee || 0 : 0,
        totalAmount: totalAmount,
        paymentDate: null,
        receiptNo: "",
        paymentMode: "",
      });
    }

    console.log(`✅ Generated ${feeSchedule.length} fee schedule entries`);
    return feeSchedule;
  } catch (error) {
    console.error("❌ Error generating fee schedule:", error);
    return [];
  }
};

// @desc    Cancel admission
// @route   PUT /api/admissions/:id/cancel
// @access  Private
exports.cancelAdmission = async (req, res) => {
  try {
    const { reason } = req.body;
    
    const admission = await Admission.findById(req.params.id);
    
    if (!admission) {
      return res.status(404).json({
        success: false,
        message: "Admission not found"
      });
    }

    // Store old status for history
    const oldStatus = admission.status;
    
    // Update admission status
    admission.status = "cancelled";
    admission.remarks = `${reason || 'No reason provided'} `;
    admission.updatedBy = req.user?.id;
    
    await admission.save();
    
    // Also update associated student if exists
    const student = await Student.findOne({ admissionId: admission._id });
    if (student) {
      student.status = "discontinued";
      student.remarks = student.remarks ? 
        `${student.remarks} | Cancelled: ${reason}` : 
        `Cancelled: ${reason}`;
      await student.save();
      
      // Remove from TeacherBatch
      try {
        const TeacherBatch = require("../models/TeacherBatch");
        const teacherBatches = await TeacherBatch.find({
          "assignedStudents.student": student._id
        });
        
        for (const tb of teacherBatches) {
          tb.assignedStudents = tb.assignedStudents.filter(
            s => s.student.toString() !== student._id.toString()
          );
          await tb.save();
        }
      } catch (tbError) {
        console.error("Error removing from TeacherBatch:", tbError);
      }
    }

    res.json({
      success: true,
      message: "Admission cancelled successfully",
      data: admission
    });
  } catch (error) {
    console.error("Cancel admission error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// Maps derived Student.status → your existing Admission.status vocabulary
const mapStudentStatusToAdmissionStatus = (studentStatus) => {
  const map = { active: "admitted", inactive: "on_hold", completed: "completed", discontinued: "cancelled" };
  return map[studentStatus] || "admitted";
};

// @desc    Put admission (or a specific course) on hold
// @route   PUT /api/admissions/:id/hold
// @body    { reason, courseType }  courseType: "all" | "primary" | additionalCourse _id
// @access  Private
exports.holdAdmission = async (req, res) => {
  try {
    const { reason, courseType = "all" } = req.body;

    const admission = await Admission.findById(req.params.id);
    if (!admission) {
      return res.status(404).json({ success: false, message: "Admission not found" });
    }

    const student = await Student.findOne({ admissionId: admission._id });

    if (student) {
      const remark = `On Hold: ${reason || "No reason provided"}`;

      if (courseType === "all") {
        student.primaryCourseStatus = "on_hold";
        student.primaryCourseOnHoldAt = new Date();
        student.primaryCourseStatusRemarks = remark;
        student.additionalCourses.forEach(ac => {
          if (ac.isActive !== false) {
            ac.status = "on_hold";
            ac.onHoldAt = new Date();
            ac.statusRemarks = remark;
          }
        });
      } else if (courseType === "primary") {
        student.primaryCourseStatus = "on_hold";
        student.primaryCourseOnHoldAt = new Date();
        student.primaryCourseStatusRemarks = remark;
      } else {
        const ac = student.additionalCourses.id(courseType);
        if (ac) {
          ac.status = "on_hold";
          ac.onHoldAt = new Date();
          ac.statusRemarks = remark;
        }
      }

      student.recomputeOverallStatus();
      student.markModified("additionalCourses");
      await student.save();
    }

    admission.status = student ? mapStudentStatusToAdmissionStatus(student.status) : "on_hold";
    admission.remarks = reason || "No reason provided";
    admission.updatedBy = req.user?.id;
    await admission.save();

    res.json({
      success: true,
      message: "Hold applied successfully",
      data: admission
    });
  } catch (error) {
    console.error("Hold admission error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @body { reason, force, courseType }  courseType: "primary" | additionalCourse _id
exports.completeAdmission = async (req, res) => {
  try {
    const { reason, force, courseType = "primary" } = req.body;

    const admission = await Admission.findById(req.params.id);
    if (!admission) {
      return res.status(404).json({ success: false, message: "Admission not found" });
    }

    // ── FEE + EXAM ELIGIBILITY CHECK (scoped to courseType) ────────
    const student = await Student.findOne({ admissionId: admission._id })
      .populate("courseCode", "examMonths");

    if (student && !force) {
      const feeEligibility = checkFeeEligibilityForCompletion(student, courseType);
      const examEligibility = await checkExamEligibilityForCompletion(student, courseType);

      if (!feeEligibility.eligible || !examEligibility.eligible) {
        return res.status(400).json({
          success: false,
          message: "Cannot mark complete — fees or exams are pending",
          reason: "FEES_PENDING",
          pendingMonths: feeEligibility.pendingMonths,
          pendingExams: examEligibility.pendingExams,
        });
      }
    }
    // ─────────────────────────────────────────────────────────

    if (student) {
      const remark = reason || "Manually completed";
      if (courseType === "primary") {
        student.primaryCourseStatus = "completed";
        student.primaryCourseCompletedAt = new Date();
        student.primaryCourseStatusRemarks = remark;
      } else {
        const ac = student.additionalCourses.id(courseType);
        if (ac) {
          ac.status = "completed";
          ac.completedAt = new Date();
          ac.statusRemarks = remark;
        }
      }
      student.recomputeOverallStatus();
      student.markModified("additionalCourses");
      await student.save();
    }

    admission.status = student ? mapStudentStatusToAdmissionStatus(student.status) : "completed";
    admission.remarks = reason || "Manually completed";
    admission.updatedBy = req.user?.id;
    await admission.save();

    res.json({
      success: true,
      message: "Course marked complete successfully",
      data: admission
    });
  } catch (error) {
    console.error("Complete admission error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @desc    Reactivate cancelled/on-hold admission (or a specific course)
// @route   PUT /api/admissions/:id/reactivate
// @body    { reason, courseType }  courseType: "all" | "primary" | additionalCourse _id
// @access  Private
exports.reactivateAdmission = async (req, res) => {
  try {
    const { reason, courseType = "all" } = req.body;

    const admission = await Admission.findById(req.params.id);
    if (!admission) {
      return res.status(404).json({ success: false, message: "Admission not found" });
    }

    const student = await Student.findOne({ admissionId: admission._id });

    if (student) {
      const remark = `Reactivated: ${reason || ""}`.trim();

      if (courseType === "all") {
        student.primaryCourseStatus = "active";
        student.primaryCourseStatusRemarks = remark;
        student.additionalCourses.forEach(ac => {
          if (ac.isActive !== false) {
            ac.status = "active";
            ac.statusRemarks = remark;
          }
        });
      } else if (courseType === "primary") {
        student.primaryCourseStatus = "active";
        student.primaryCourseStatusRemarks = remark;
      } else {
        const ac = student.additionalCourses.id(courseType);
        if (ac) {
          ac.status = "active";
          ac.statusRemarks = remark;
        }
      }

      student.recomputeOverallStatus();
      student.markModified("additionalCourses");
      await student.save();

      // Re-add to TeacherBatch if needed
      try {
        await assignStudentToFacultyBatch(student);
        console.log(`✅ Student re-added to TeacherBatch after reactivation`);
      } catch (tbError) {
        console.error("Error reassigning to TeacherBatch:", tbError);
      }
    }

    admission.status = student ? mapStudentStatusToAdmissionStatus(student.status) : "admitted";
    admission.remarks = reason || "Reactivated";
    admission.updatedBy = req.user?.id;
    await admission.save();

    res.json({
      success: true,
      message: "Reactivated successfully",
      data: admission
    });
  } catch (error) {
    console.error("Reactivate admission error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @desc    Auto-check for completed students (Run via cron job)
// @access  Internal
exports.autoCompleteStudents = async () => {
  try {
    console.log("🤖 Running auto-complete check...");

    const students = await Student.find({
      status: "active",
      isActive: true
    }).populate('courseCode');

    let completed = 0;

    for (const student of students) {

      // ✅ FIX 1: Parse duration correctly (e.g. "12 months" → 12)
      const durationRaw = student.courseCode?.duration || "12";
      const durationMatch = String(durationRaw).match(/\d+/);
      const courseDuration = durationMatch ? parseInt(durationMatch[0]) : 12;

      const monthsSinceAdmission = Math.floor(
        (new Date() - new Date(student.admissionDate)) / (1000 * 60 * 60 * 24 * 30)
      );

      // ✅ FIX 2: Check fees using correct field (status === "paid")
      const allFeesPaid = student.feeSchedule.length > 0 &&
        student.feeSchedule.every(fee => fee.status === "paid");

      // ✅ FIX 3: Check all exam months are paid
      const allExamsPaid = student.feeSchedule
        .filter(fee => fee.isExamMonth === true)
        .every(fee => fee.status === "paid");

      // ✅ Complete only if: duration passed AND all fees paid AND all exams paid
      if (monthsSinceAdmission >= courseDuration && allFeesPaid && allExamsPaid) {

        student.status = "completed";
        student.remarks = `${student.remarks || ''} | Auto-completed on ${new Date().toLocaleDateString()}`;
        await student.save();

        const admission = await Admission.findById(student.admissionId);
        if (admission) {
          admission.status = "completed";
          admission.remarks = `${admission.remarks || ''} | Auto-completed on ${new Date().toLocaleDateString()}`;
          await admission.save();
        }

        completed++;
        console.log(`✅ Auto-completed: ${student.fullName} (${student.studentId})`);
      }
    }

    console.log(`🤖 Auto-complete finished: ${completed} students marked complete`);
    return { success: true, completed };

  } catch (error) {
    console.error("❌ Auto-complete error:", error);
    return { success: false, error: error.message };
  }
};

// @desc    Auto-check for hold students (Run via cron job)
// @access  Internal
exports.autoHoldStudents = async () => {
  try {
    console.log("🤖 Running auto-hold check...");
    
    // Find all active students
    const students = await Student.find({ 
      status: "active",
      isActive: true 
    }).populate('courseCode');
    
    let onHold = 0;
    
    for (const student of students) {
      // Check course duration completed
      const courseDuration = student.courseCode?.duration || 12;
      const monthsSinceAdmission = Math.floor(
        (new Date() - new Date(student.admissionDate)) / (1000 * 60 * 60 * 24 * 30)
      );
      
      // If duration completed but fees pending
      if (monthsSinceAdmission >= courseDuration) {
        const hasPendingFees = student.feeSchedule.some(
          fee => fee.status !== "paid" && fee.balanceAmount > 0
        );
        
        if (hasPendingFees) {
          // Update student
          student.status = "inactive";
          student.remarks = `${student.remarks || ''} | Auto-hold: Duration completed but fees pending`;
          await student.save();
          
          // Update associated admission
          const admission = await Admission.findById(student.admissionId);
          if (admission) {
            admission.status = "on_hold";
            admission.remarks = `${admission.remarks || ''} | Auto-hold: Duration completed but fees pending`;
            await admission.save();
          }
          
          onHold++;
          console.log(`⚠️ Auto-hold: ${student.fullName} (${student.studentId}) - Duration completed, fees pending`);
        }
      }
    }
    
    console.log(`🤖 Auto-hold finished: ${onHold} students put on hold`);
    return { success: true, onHold };
    
  } catch (error) {
    console.error("❌ Auto-hold error:", error);
    return { success: false, error: error.message };
  }
};

exports.repairTeacherBatches = async (req, res) => {
  try {
    const TeacherBatch = require("../models/TeacherBatch");
    const students = await Student.find({ 
      facultyAllot: { $ne: "Not Allotted" },
      status: "active"
    });

    let fixed = 0, skipped = 0;

    for (const student of students) {
      const alreadyLinked = await TeacherBatch.findOne({
        "assignedStudents.student": student._id
      });

      if (!alreadyLinked) {
        try {
          await assignStudentToFacultyBatch(student);
          fixed++;
          console.log(`✅ Repaired: ${student.studentId}`);
        } catch (e) {
          skipped++;
          console.log(`⚠️ Skipped: ${student.studentId} — ${e.message}`);
        }
      }
    }

    res.json({ success: true, fixed, skipped });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.assignStudentToFacultyBatch = assignStudentToFacultyBatch;
exports.checkExamEligibilityForCompletion = checkExamEligibilityForCompletion;