// backend/utils/cabinNotificationHelper.js
const User = require('../models/User');
const Notification = require('../models/Notification');

/**
 * Sends an in-app notification to any student account linked via studentUserId or matching mobile number.
 */
const notifyStudentOnCabinEvent = async ({ booking, eventType, title, message }) => {
  if (!booking) return;

  try {
    const userIdSet = new Set();
    if (booking.studentUserId) {
      userIdSet.add(String(booking.studentUserId));
    }

    if (booking.mobileNumber) {
      const matchedStudents = await User.find({
        role: 'student',
        phone: booking.mobileNumber
      })
        .select('_id')
        .lean();

      matchedStudents.forEach((u) => userIdSet.add(String(u._id)));
    }

    if (userIdSet.size === 0) return;

    const docs = Array.from(userIdSet).map((userId) => ({
      userId,
      title,
      message,
      type: 'cabin_status',
      data: {
        eventType,
        bookingId: booking._id,
        cabinId: booking.cabinId,
        cabinNumber: booking.cabinNumber,
        status: booking.status,
        planLabel: booking.planLabel,
        monthlyFee: booking.monthlyFee,
        preferredShift: booking.preferredShift,
        joiningDate: booking.joiningDate,
        confirmedAt: booking.confirmedAt,
        nextRenewalDate: booking.nextRenewalDate,
        holdExpiresAt: booking.holdExpiresAt
      }
    }));

    await Notification.insertMany(docs);
  } catch (error) {
    console.error('⚠️ Failed to create student cabin notification:', error.message);
  }
};

module.exports = { notifyStudentOnCabinEvent };
