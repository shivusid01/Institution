// backend/routes/cabinRoutes.js
const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const {
  getPublicCabins,
  requestCabinHold,
  checkTrackedHolds,
  getStudentMyBookings,
  dismissStudentBooking,
  getStudentNotifications,
  markStudentNotificationRead,
  markAllStudentNotificationsRead,
  getAdminDashboard,
  getBookingById,
  createCabins,
  deleteCabin,
  updateCabinMeta,
  updateCabinStatus,
  updateBookingDetails,
  renewBooking,
  getActivityLogs,
  getAdminNotifications,
  markCabinNotificationRead,
  markAllCabinNotificationsRead
} = require('../controllers/cabinController');
const { protect, authorize } = require('../middleware/authMiddleware');

const holdRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many cabin hold requests from this IP. Please try again after 15 minutes or call the admin directly.'
  }
});

const statusCheckLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false
});

// Public routes (sanitized availability only; zero student personal data)
router.get('/public', getPublicCabins);
router.post('/:id/hold', holdRequestLimiter, requestCabinHold);
router.post('/my-status', statusCheckLimiter, checkTrackedHolds);

// Protected Student routes
router.get('/student/my-bookings', protect, authorize('student'), getStudentMyBookings);
router.patch('/student/my-bookings/:bookingId/dismiss', protect, authorize('student'), dismissStudentBooking);
router.get('/student/notifications', protect, authorize('student'), getStudentNotifications);
router.patch('/student/notifications/read-all', protect, authorize('student'), markAllStudentNotificationsRead);
router.patch('/student/notifications/:id/read', protect, authorize('student'), markStudentNotificationRead);

// Protected Admin routes
router.use('/admin', protect, authorize('admin'));

router.get('/admin/dashboard', getAdminDashboard);
router.get('/admin/logs', getActivityLogs);
router.get('/admin/notifications', getAdminNotifications);
router.patch('/admin/notifications/read-all', markAllCabinNotificationsRead);
router.patch('/admin/notifications/:id/read', markCabinNotificationRead);
router.get('/admin/bookings/:bookingId', getBookingById);
router.post('/admin/cabins', createCabins);
router.patch('/admin/cabins/:id', updateCabinMeta);
router.delete('/admin/cabins/:id', deleteCabin);
router.patch('/admin/cabins/:id/status', updateCabinStatus);
router.put('/admin/bookings/:bookingId', updateBookingDetails);
router.post('/admin/bookings/:bookingId/renew', renewBooking);

module.exports = router;
