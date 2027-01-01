const express = require("express");
const router = express.Router();
const { protect, authorize } = require("../middlewares/authMiddleware");
const CourseRequest = require("../models/CourseRequest");
const courseExtensionController = require("../controllers/courseExtensionController");
const courseConversionController = require("../controllers/courseConversionController");

router.use(protect);
router.use(authorize("admin", "faculty", "instructor"));

// Admin sees every request, faculty see only their own
router.get("/", async (req, res) => {
  try {
    const filter = {};
    if (req.query.type) filter.type = req.query.type;
    if (req.user.role !== "admin") filter.requestedBy = req.user._id;

    const data = await CourseRequest.find(filter)
      .populate("studentId", "fullName studentId course")
      .populate("newCourseId", "courseFullName")
      .sort({ createdAt: -1 });

    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Runs the normal extension / conversion code and captures what it answers
const runController = async (handler, req, body) => {
  let statusCode = 200;
  let payload;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      payload = data;
      return this;
    },
  };
  await handler({ body, user: req.user, requestedByName: req.requestedByName, params: {}, query: {} }, res);
  return { statusCode, payload };
};

router.put("/:id/approve", authorize("admin"), async (req, res) => {
  let request;
  try {
    // "processing" stops the same request being accepted twice
    request = await CourseRequest.findOneAndUpdate(
      { _id: req.params.id, status: "pending" },
      { status: "processing" },
      { new: true }
    );
    if (!request) {
      return res.status(400).json({ success: false, message: "This request is no longer pending" });
    }

    const handler =
      request.type === "extension"
        ? courseExtensionController.extendStudentCourse
        : courseConversionController.convertStudentCourse;

    const body = { ...request.body };
    delete body.convertedBy; // record the approving admin

    req.requestedByName = request.requestedByName;

    const { statusCode, payload } = await runController(handler, req, body);

    if (statusCode >= 400 || !payload?.success) {
      await CourseRequest.findByIdAndUpdate(request._id, { status: "pending" });
      return res.status(statusCode >= 400 ? statusCode : 400).json(payload || { success: false, message: "Approval failed" });
    }

    await CourseRequest.findByIdAndUpdate(request._id, {
      status: "approved",
      reviewedBy: req.user._id,
      reviewedAt: new Date(),
    });
    res.json({ success: true, message: "Request accepted", data: payload.data });
  } catch (err) {
    if (request) await CourseRequest.findByIdAndUpdate(request._id, { status: "pending" });
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put("/:id/reject", authorize("admin"), async (req, res) => {
  try {
    const request = await CourseRequest.findOneAndUpdate(
      { _id: req.params.id, status: "pending" },
      { status: "rejected", reviewedBy: req.user._id, reviewedAt: new Date() },
      { new: true }
    );
    if (!request) {
      return res.status(400).json({ success: false, message: "This request is no longer pending" });
    }
    res.json({ success: true, message: "Request rejected" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;