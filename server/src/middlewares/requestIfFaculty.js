const CourseRequest = require("../models/CourseRequest");

// Admin actions run straight away. Anyone else only creates a pending request.
module.exports = (type) => async (req, res, next) => {
  if (req.user?.role === "admin") return next();

  try {
    const { studentId, newCourseId } = req.body;
    if (!studentId || !newCourseId) {
      return res.status(400).json({ success: false, message: "Student and course are required" });
    }

    const waiting = await CourseRequest.findOne({
      type,
      studentId,
      status: { $in: ["pending", "processing"] },
    });
    if (waiting) {
      return res.status(400).json({ success: false, message: "A request for this student is already waiting for approval" });
    }

    await CourseRequest.create({
      type,
      studentId,
      newCourseId,
      body: req.body,
      requestedBy: req.user._id,
      requestedByName: req.user.fullName || req.user.email,
    });

    res.json({ success: true, pending: true, message: "Request sent. Waiting for admin approval." });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};