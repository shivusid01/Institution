// backend/controllers/cabinController.js
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const LibraryCabin = require('../models/LibraryCabin');
const CabinBooking = require('../models/CabinBooking');
const CabinRenewal = require('../models/CabinRenewal');
const CabinActivityLog = require('../models/CabinActivityLog');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { notifyStudentOnCabinEvent } = require('../utils/cabinNotificationHelper');
const {
  CABIN_PLANS,
  CABIN_PLAN_MAP,
  SHIFT_OPTIONS,
  HOLD_DURATION_MS,
  LIBRARY_CONTACT,
  normalizeCabinLabel,
  addOneMonth,
  naturalCabinCompare,
  getRenewalMeta
} = require('../constants/cabinPlans');
const { expireOverdueHolds } = require('../utils/cabinExpiryService');

const getTodayISTDateString = () => {
  const now = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istDate = new Date(now.getTime() + istOffsetMs);
  return istDate.toISOString().split('T')[0];
};

const extractOptionalUserId = (req) => {
  try {
    const authHeader = req.headers?.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ') || !process.env.JWT_SECRET) {
      return null;
    }
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return decoded?.id && mongoose.Types.ObjectId.isValid(decoded.id) ? decoded.id : null;
  } catch {
    return null;
  }
};

const normalizeMobileNumber = (raw) => {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  let digits = String(raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
};

const validateBookingPayload = (body, { allowPastDate = false } = {}) => {
  const errors = [];
  const studentName = typeof body.studentName === 'string' ? body.studentName.trim() : '';
  const mobileNumber = normalizeMobileNumber(body.mobileNumber);
  const planLabel = typeof body.planLabel === 'string' ? body.planLabel.trim() : '';
  const preferredShift = body.preferredShift && SHIFT_OPTIONS.includes(body.preferredShift)
    ? body.preferredShift
    : 'All';
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

  if (studentName.length < 2 || studentName.length > 100) {
    errors.push('Student full name must be between 2 and 100 characters');
  }
  if (!/^\d{10}$/.test(mobileNumber)) {
    errors.push('Please enter a valid 10-digit mobile number');
  }
  const plan = CABIN_PLAN_MAP[planLabel];
  if (!plan) {
    errors.push('Please select a valid monthly plan');
  }

  let joiningDateObj = null;
  if (!body.joiningDate) {
    errors.push('Preferred joining date is required');
  } else {
    const parsed = new Date(body.joiningDate);
    if (Number.isNaN(parsed.getTime())) {
      errors.push('Invalid joining date');
    } else {
      const joiningStr = parsed.toISOString().split('T')[0];
      const todayIST = getTodayISTDateString();
      if (!allowPastDate && joiningStr < todayIST) {
        errors.push('Joining date cannot be in the past');
      }
      joiningDateObj = new Date(`${joiningStr}T00:00:00.000Z`);
    }
  }

  return {
    errors,
    data: {
      studentName,
      mobileNumber,
      plan,
      preferredShift,
      joiningDate: joiningDateObj,
      notes
    }
  };
};

// ============================================================================
// PUBLIC ENDPOINTS (NO PRIVATE STUDENT DATA EXPOSED)
// ============================================================================

// @desc    Get public cabin availability & summary
// @route   GET /api/cabins/public
// @access  Public
const getPublicCabins = async (req, res, next) => {
  try {
    await expireOverdueHolds();

    const { shift } = req.query;
    const allCabins = await LibraryCabin.find({})
      .select('_id cabinNumber status shift')
      .lean();

    allCabins.sort(naturalCabinCompare);

    const summary = {
      totalCabins: allCabins.length,
      availableCabins: allCabins.filter((c) => c.status === 'available').length,
      onHoldCabins: allCabins.filter((c) => c.status === 'on_hold').length,
      bookedCabins: allCabins.filter((c) => c.status === 'booked').length
    };

    let visibleCabins = allCabins;
    if (shift && shift !== 'All' && SHIFT_OPTIONS.includes(shift)) {
      visibleCabins = allCabins.filter(
        (c) => c.status === 'available' && (c.shift === 'All' || c.shift === shift)
      );
    }

    const sanitizedCabins = visibleCabins.map((c) => ({
      _id: c._id,
      cabinNumber: c.cabinNumber,
      status: c.status,
      shift: c.shift || 'All'
    }));

    res.status(200).json({
      success: true,
      summary,
      cabins: sanitizedCabins,
      plans: CABIN_PLANS,
      shifts: SHIFT_OPTIONS,
      contact: LIBRARY_CONTACT
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Request a 24-hour temporary hold on an available cabin
// @route   POST /api/cabins/:id/hold
// @access  Public
const requestCabinHold = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid cabin identifier'
      });
    }

    const { errors, data } = validateBookingPayload(req.body, { allowPastDate: false });
    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: errors[0],
        errors
      });
    }

    // Expire any overdue holds before checking availability
    await expireOverdueHolds();

    const existingCabin = await LibraryCabin.findById(id).lean();
    if (!existingCabin) {
      return res.status(404).json({
        success: false,
        message: 'Library cabin not found'
      });
    }

    if (
      existingCabin.shift &&
      existingCabin.shift !== 'All' &&
      data.preferredShift !== 'All' &&
      existingCabin.shift !== data.preferredShift
    ) {
      return res.status(400).json({
        success: false,
        message: `Cabin ${existingCabin.cabinNumber} is reserved for ${existingCabin.shift} shift.`
      });
    }

    const now = new Date();
    const holdExpiresAt = new Date(now.getTime() + HOLD_DURATION_MS);
    const bookingId = new mongoose.Types.ObjectId();

    // Atomic conditional update prevents simultaneous holds on the same cabin
    const lockedCabin = await LibraryCabin.findOneAndUpdate(
      { _id: id, status: 'available' },
      {
        $set: {
          status: 'on_hold',
          holdCreatedAt: now,
          holdExpiresAt,
          currentBookingId: bookingId
        }
      },
      { new: true }
    );

    if (!lockedCabin) {
      return res.status(409).json({
        success: false,
        message: `Cabin ${existingCabin.cabinNumber} is no longer available. Another student just placed a hold or booked it.`
      });
    }

    const effectiveShift =
      data.preferredShift !== 'All' ? data.preferredShift : existingCabin.shift || 'All';
    const nextRenewalDate = addOneMonth(data.joiningDate);
    const trackingToken = crypto.randomBytes(24).toString('hex');
    const studentUserId = extractOptionalUserId(req);

    try {
      await CabinBooking.create({
        _id: bookingId,
        cabinId: lockedCabin._id,
        cabinNumber: lockedCabin.cabinNumber,
        studentName: data.studentName,
        mobileNumber: data.mobileNumber,
        planLabel: data.plan.label,
        planHours: data.plan.hours,
        monthlyFee: data.plan.monthlyFee,
        preferredShift: effectiveShift,
        joiningDate: data.joiningDate,
        holdCreatedAt: now,
        holdExpiresAt,
        nextRenewalDate,
        status: 'on_hold',
        studentUserId,
        trackingToken,
        createdByAdmin: false
      });
    } catch (bookingErr) {
      // Roll back cabin lock if booking record creation fails
      await LibraryCabin.findOneAndUpdate(
        { _id: lockedCabin._id, currentBookingId: bookingId },
        {
          $set: {
            status: 'available',
            holdCreatedAt: null,
            holdExpiresAt: null,
            currentBookingId: null
          }
        }
      );
      throw bookingErr;
    }

    await CabinActivityLog.create({
      cabinId: lockedCabin._id,
      cabinNumber: lockedCabin.cabinNumber,
      bookingId,
      action: 'hold_requested',
      previousStatus: 'available',
      newStatus: 'on_hold',
      studentName: data.studentName,
      mobileNumber: data.mobileNumber,
      details: `24-hour hold requested by ${data.studentName} (${data.mobileNumber}) for ${data.plan.label} (₹${data.plan.monthlyFee}/month), joining ${data.joiningDate.toISOString().split('T')[0]}.`,
      performedByName: 'Student (Public)',
      timestamp: now
    });

    // Notify all admin users about the new cabin hold request
    try {
      const admins = await User.find({ role: 'admin' }).select('_id').lean();
      if (admins.length > 0) {
        await Notification.insertMany(
          admins.map((admin) => ({
            userId: admin._id,
            title: `New Cabin Hold: ${lockedCabin.cabinNumber}`,
            message: `${data.studentName} (${data.mobileNumber}) requested a 24h hold for ${data.plan.label} (₹${data.plan.monthlyFee}/mo).`,
            type: 'cabin_hold',
            data: {
              cabinId: lockedCabin._id,
              cabinNumber: lockedCabin.cabinNumber,
              bookingId,
              studentName: data.studentName,
              mobileNumber: data.mobileNumber,
              planLabel: data.plan.label,
              monthlyFee: data.plan.monthlyFee,
              holdExpiresAt
            }
          }))
        );
      }
    } catch (notifyErr) {
      console.error('⚠️ Failed to create admin cabin hold notification:', notifyErr.message);
    }

    res.status(201).json({
      success: true,
      message: 'Your cabin request has been submitted successfully!',
      holdConfirmation: {
        bookingId,
        trackingToken,
        cabinId: lockedCabin._id,
        cabinNumber: lockedCabin.cabinNumber,
        planLabel: data.plan.label,
        monthlyFee: data.plan.monthlyFee,
        joiningDate: data.joiningDate,
        holdCreatedAt: now,
        holdExpiresAt,
        contact: LIBRARY_CONTACT
      }
    });
  } catch (error) {
    next(error);
  }
};

// ============================================================================
// ADMIN ENDPOINTS (PROTECTED: ADMIN ROLE ONLY)
// ============================================================================

// @desc    Get full admin library cabin dashboard data
// @route   GET /api/cabins/admin/dashboard
// @access  Private/Admin
const getAdminDashboard = async (req, res, next) => {
  try {
    await expireOverdueHolds();

    const parsedReminderDays = parseInt(req.query.reminderDays, 10);
    const reminderDays =
      Number.isInteger(parsedReminderDays) && parsedReminderDays >= 1 && parsedReminderDays <= 30
        ? parsedReminderDays
        : 5;

    const cabins = await LibraryCabin.find({})
      .populate('currentBookingId')
      .lean();

    cabins.sort(naturalCabinCompare);

    const bookingIds = cabins
      .map((c) => (c.currentBookingId ? c.currentBookingId._id : null))
      .filter(Boolean);

    const renewals = bookingIds.length > 0
      ? await CabinRenewal.find({ bookingId: { $in: bookingIds } })
          .sort({ renewedAt: -1 })
          .lean()
      : [];

    const renewalsByBooking = renewals.reduce((acc, rec) => {
      const key = String(rec.bookingId);
      if (!acc[key]) acc[key] = [];
      acc[key].push(rec);
      return acc;
    }, {});

    let renewalDueSoon = 0;
    let renewalExpired = 0;

    const enrichedCabins = cabins.map((cabin) => {
      const booking = cabin.currentBookingId || null;
      let renewalMeta = { renewalStatus: 'none', daysRemaining: null };
      let bookingRenewals = [];

      if (booking && cabin.status === 'booked') {
        renewalMeta = getRenewalMeta(booking.nextRenewalDate, reminderDays);
        if (renewalMeta.renewalStatus === 'due_soon') renewalDueSoon += 1;
        if (renewalMeta.renewalStatus === 'expired') renewalExpired += 1;
        bookingRenewals = renewalsByBooking[String(booking._id)] || [];
      }

      return {
        _id: cabin._id,
        cabinNumber: cabin.cabinNumber,
        status: cabin.status,
        shift: cabin.shift || 'All',
        holdCreatedAt: cabin.holdCreatedAt,
        holdExpiresAt: cabin.holdExpiresAt,
        createdAt: cabin.createdAt,
        updatedAt: cabin.updatedAt,
        currentBooking: booking
          ? {
              ...booking,
              renewalStatus: renewalMeta.renewalStatus,
              daysRemaining: renewalMeta.daysRemaining,
              renewalHistory: bookingRenewals
            }
          : null
      };
    });

    const allBookings = await CabinBooking.find({})
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const expiredHolds = allBookings.filter((b) => b.status === 'expired').slice(0, 50);

    const stats = {
      totalCabins: enrichedCabins.length,
      availableCabins: enrichedCabins.filter((c) => c.status === 'available').length,
      onHoldCabins: enrichedCabins.filter((c) => c.status === 'on_hold').length,
      bookedCabins: enrichedCabins.filter((c) => c.status === 'booked').length,
      renewalDueSoon,
      renewalExpired,
      renewalDue: renewalDueSoon + renewalExpired,
      expiredBookings: allBookings.filter((b) => b.status === 'expired').length
    };

    const recentLogs = await CabinActivityLog.find({})
      .sort({ timestamp: -1 })
      .limit(100)
      .lean();

    res.status(200).json({
      success: true,
      reminderDays,
      stats,
      cabins: enrichedCabins,
      allBookings,
      expiredHolds,
      recentLogs,
      plans: CABIN_PLANS,
      shifts: SHIFT_OPTIONS
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get complete single booking record with renewal & activity history
// @route   GET /api/cabins/admin/bookings/:bookingId
// @access  Private/Admin
const getBookingById = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
      return res.status(400).json({ success: false, message: 'Invalid booking ID' });
    }

    const booking = await CabinBooking.findById(bookingId).lean();
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking record not found' });
    }

    const [renewals, logs] = await Promise.all([
      CabinRenewal.find({ bookingId: booking._id }).sort({ renewedAt: -1 }).lean(),
      CabinActivityLog.find({ bookingId: booking._id }).sort({ timestamp: -1 }).lean()
    ]);

    res.status(200).json({
      success: true,
      booking: {
        ...booking,
        renewalMeta: booking.status === 'booked' ? getRenewalMeta(booking.nextRenewalDate) : null,
        renewalHistory: renewals,
        activityHistory: logs
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Add single cabin, bulk add cabins, or set target cabin count
// @route   POST /api/cabins/admin/cabins
// @access  Private/Admin
const createCabins = async (req, res, next) => {
  try {
    const { mode = 'single', cabinNumber, targetTotal, count, prefix = 'C-', shift = 'All' } = req.body;
    const validShift = SHIFT_OPTIONS.includes(shift) ? shift : 'All';
    const adminName = req.user?.name || req.user?.email || 'Admin';

    if (mode === 'single') {
      const cleaned = typeof cabinNumber === 'string' ? cabinNumber.trim().replace(/\s+/g, ' ') : '';
      if (!cleaned) {
        return res.status(400).json({
          success: false,
          message: 'Cabin label is required (e.g., C-01, Cabin 1, A-1)'
        });
      }
      if (cleaned.length > 30) {
        return res.status(400).json({
          success: false,
          message: 'Cabin label cannot exceed 30 characters'
        });
      }

      const normalized = normalizeCabinLabel(cleaned);
      const duplicate = await LibraryCabin.findOne({ labelNormalized: normalized }).lean();
      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: `Cabin "${duplicate.cabinNumber}" already exists. Duplicate cabin labels are not allowed.`
        });
      }

      const cabin = await LibraryCabin.create({
        cabinNumber: cleaned,
        labelNormalized: normalized,
        status: 'available',
        shift: validShift,
        createdBy: req.user?._id || null
      });

      await CabinActivityLog.create({
        cabinId: cabin._id,
        cabinNumber: cabin.cabinNumber,
        action: 'cabin_created',
        previousStatus: null,
        newStatus: 'available',
        details: `Created single cabin ${cabin.cabinNumber} (Shift: ${validShift}).`,
        performedBy: req.user?._id || null,
        performedByName: adminName
      });

      return res.status(201).json({
        success: true,
        message: `Cabin ${cabin.cabinNumber} added successfully.`,
        createdCount: 1,
        cabins: [cabin]
      });
    }

    // Bulk creation: 'set_total' or 'bulk_add'
    const existingCabins = await LibraryCabin.find({}).select('cabinNumber labelNormalized').lean();
    const existingSet = new Set(existingCabins.map((c) => c.labelNormalized));
    const cleanPrefix = typeof prefix === 'string' && prefix.trim() ? prefix.trim() : 'C-';

    let cabinsToCreateCount = 0;

    if (mode === 'set_total') {
      const target = Number(targetTotal);
      if (!Number.isInteger(target) || target < 1 || target > 500) {
        return res.status(400).json({
          success: false,
          message: 'Target cabin count must be a whole number between 1 and 500'
        });
      }

      if (target <= existingCabins.length) {
        return res.status(200).json({
          success: true,
          createdCount: 0,
          cabins: [],
          message: `Current total is ${existingCabins.length} cabins. Reducing target count to ${target} does not delete existing cabins.`
        });
      }

      cabinsToCreateCount = target - existingCabins.length;
    } else if (mode === 'bulk_add') {
      const addCount = Number(count);
      if (!Number.isInteger(addCount) || addCount < 1 || addCount > 200) {
        return res.status(400).json({
          success: false,
          message: 'Number of cabins to add must be a whole number between 1 and 200'
        });
      }
      if (existingCabins.length + addCount > 500) {
        return res.status(400).json({
          success: false,
          message: 'Total cabin count cannot exceed 500'
        });
      }
      cabinsToCreateCount = addCount;
    } else {
      return res.status(400).json({
        success: false,
        message: 'Invalid creation mode. Use single, set_total, or bulk_add.'
      });
    }

    // Determine next index based on existing numeric suffixes for the prefix
    const escapedPrefix = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const suffixRegex = new RegExp(`^${escapedPrefix}(\\d+)$`, 'i');
    let maxExistingIndex = 0;
    for (const c of existingCabins) {
      const match = c.cabinNumber.match(suffixRegex);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxExistingIndex) maxExistingIndex = num;
      }
    }

    const docsToInsert = [];
    let candidateNum = maxExistingIndex + 1;

    while (docsToInsert.length < cabinsToCreateCount) {
      const formattedNum = candidateNum < 10 ? `0${candidateNum}` : `${candidateNum}`;
      const label = `${cleanPrefix}${formattedNum}`;
      const normalized = normalizeCabinLabel(label);

      if (!existingSet.has(normalized)) {
        existingSet.add(normalized);
        docsToInsert.push({
          cabinNumber: label,
          labelNormalized: normalized,
          status: 'available',
          shift: validShift,
          createdBy: req.user?._id || null
        });
      }
      candidateNum += 1;
    }

    const insertedCabins = await LibraryCabin.insertMany(docsToInsert);
    const firstLabel = insertedCabins[0]?.cabinNumber;
    const lastLabel = insertedCabins[insertedCabins.length - 1]?.cabinNumber;

    await CabinActivityLog.create({
      cabinId: insertedCabins[0]?._id || null,
      cabinNumber: insertedCabins.length === 1 ? firstLabel : `${firstLabel}..${lastLabel}`,
      action: 'cabins_bulk_created',
      previousStatus: null,
      newStatus: 'available',
      details: `Generated ${insertedCabins.length} cabin(s) (${firstLabel} to ${lastLabel}, Shift: ${validShift}). Total cabins: ${existingCabins.length + insertedCabins.length}.`,
      performedBy: req.user?._id || null,
      performedByName: adminName
    });

    res.status(201).json({
      success: true,
      message: `Successfully added ${insertedCabins.length} cabin(s) (${firstLabel} to ${lastLabel}).`,
      createdCount: insertedCabins.length,
      cabins: insertedCabins
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete an available cabin (requires confirmation on UI)
// @route   DELETE /api/cabins/admin/cabins/:id
// @access  Private/Admin
const deleteCabin = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid cabin ID' });
    }

    const cabin = await LibraryCabin.findById(id);
    if (!cabin) {
      return res.status(404).json({ success: false, message: 'Cabin not found' });
    }

    if (cabin.status !== 'available') {
      return res.status(400).json({
        success: false,
        message: `Cabin ${cabin.cabinNumber} is currently ${cabin.status.replace('_', ' ')}. Please release the cabin to Available before deleting it.`
      });
    }

    const deletedLabel = cabin.cabinNumber;
    await cabin.deleteOne();

    await CabinActivityLog.create({
      cabinId: null,
      cabinNumber: deletedLabel,
      action: 'cabin_deleted',
      previousStatus: 'available',
      newStatus: null,
      details: `Deleted cabin ${deletedLabel}.`,
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin'
    });

    res.status(200).json({
      success: true,
      message: `Cabin ${deletedLabel} deleted successfully.`
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update cabin label or shift
// @route   PATCH /api/cabins/admin/cabins/:id
// @access  Private/Admin
const updateCabinMeta = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { cabinNumber, shift } = req.body;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid cabin ID' });
    }

    const cabin = await LibraryCabin.findById(id);
    if (!cabin) {
      return res.status(404).json({ success: false, message: 'Cabin not found' });
    }

    const oldLabel = cabin.cabinNumber;

    if (typeof cabinNumber === 'string' && cabinNumber.trim()) {
      const cleaned = cabinNumber.trim().replace(/\s+/g, ' ');
      const normalized = normalizeCabinLabel(cleaned);
      const duplicate = await LibraryCabin.findOne({
        labelNormalized: normalized,
        _id: { $ne: cabin._id }
      }).lean();

      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: `Cabin label "${duplicate.cabinNumber}" is already in use.`
        });
      }
      cabin.cabinNumber = cleaned;
      cabin.labelNormalized = normalized;
    }

    if (shift && SHIFT_OPTIONS.includes(shift)) {
      cabin.shift = shift;
    }

    await cabin.save();

    if (cabin.currentBookingId && oldLabel !== cabin.cabinNumber) {
      await CabinBooking.findByIdAndUpdate(cabin.currentBookingId, {
        $set: { cabinNumber: cabin.cabinNumber, updatedBy: req.user?._id || null }
      });
    }

    await CabinActivityLog.create({
      cabinId: cabin._id,
      cabinNumber: cabin.cabinNumber,
      action: 'details_updated',
      previousStatus: cabin.status,
      newStatus: cabin.status,
      details: `Updated cabin settings (${oldLabel} -> ${cabin.cabinNumber}, Shift: ${cabin.shift}).`,
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin'
    });

    res.status(200).json({
      success: true,
      message: 'Cabin updated successfully',
      cabin
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Admin three-state cabin status transitions & manual override
// @route   PATCH /api/cabins/admin/cabins/:id/status
// @access  Private/Admin
const updateCabinStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { action, expiredBookingId, targetStatus, nextRenewalDate: customRenewalDate } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid cabin ID' });
    }

    await expireOverdueHolds();

    const cabin = await LibraryCabin.findById(id);
    if (!cabin) {
      return res.status(404).json({ success: false, message: 'Cabin not found' });
    }

    const now = new Date();
    const adminName = req.user?.name || req.user?.email || 'Admin';
    const prevStatus = cabin.status;

    // 1. Confirm an existing on_hold booking -> booked
    if (action === 'confirm') {
      if (cabin.status !== 'on_hold' || !cabin.currentBookingId) {
        return res.status(400).json({
          success: false,
          message: 'Only a cabin currently On Hold with an active request can be confirmed directly. Use Book Cabin to create a new booking.'
        });
      }

      const booking = await CabinBooking.findById(cabin.currentBookingId);
      if (!booking) {
        return res.status(404).json({ success: false, message: 'Hold booking record not found' });
      }

      const renewalDate = customRenewalDate
        ? new Date(customRenewalDate)
        : booking.nextRenewalDate || addOneMonth(booking.joiningDate);

      booking.status = 'booked';
      booking.confirmedAt = now;
      booking.nextRenewalDate = renewalDate;
      booking.studentDismissed = false;
      booking.updatedBy = req.user?._id || null;
      await booking.save();

      cabin.status = 'booked';
      cabin.holdCreatedAt = null;
      cabin.holdExpiresAt = null;
      await cabin.save();

      await CabinActivityLog.create({
        cabinId: cabin._id,
        cabinNumber: cabin.cabinNumber,
        bookingId: booking._id,
        action: 'booking_confirmed',
        previousStatus: prevStatus,
        newStatus: 'booked',
        studentName: booking.studentName,
        mobileNumber: booking.mobileNumber,
        details: `Booking confirmed for ${booking.studentName} (${booking.mobileNumber}), ${booking.planLabel} (₹${booking.monthlyFee}/mo). Next renewal: ${renewalDate.toISOString().split('T')[0]}.`,
        performedBy: req.user?._id || null,
        performedByName: adminName,
        timestamp: now
      });

      await notifyStudentOnCabinEvent({
        booking,
        eventType: 'confirmed',
        title: `Seat Confirmed: Cabin ${cabin.cabinNumber}`,
        message: `Your hold request for Cabin ${cabin.cabinNumber} (${booking.planLabel} • ₹${booking.monthlyFee}/mo) has been confirmed by the admin. Next renewal: ${renewalDate.toISOString().split('T')[0]}.`
      });

      return res.status(200).json({
        success: true,
        message: `Cabin ${cabin.cabinNumber} booking confirmed for ${booking.studentName}.`
      });
    }

    // 2. Release cabin / Mark Available
    if (action === 'release' || action === 'mark_available') {
      if (cabin.status === 'available' && !cabin.currentBookingId) {
        return res.status(200).json({
          success: true,
          message: `Cabin ${cabin.cabinNumber} is already Available.`
        });
      }

      let booking = null;
      if (cabin.currentBookingId) {
        booking = await CabinBooking.findById(cabin.currentBookingId);
        if (booking) {
          booking.status = prevStatus === 'on_hold' ? 'cancelled' : 'released';
          booking.releasedAt = now;
          booking.studentDismissed = false;
          booking.updatedBy = req.user?._id || null;
          await booking.save();
        }
      }

      cabin.status = 'available';
      cabin.holdCreatedAt = null;
      cabin.holdExpiresAt = null;
      cabin.currentBookingId = null;
      await cabin.save();

      await CabinActivityLog.create({
        cabinId: cabin._id,
        cabinNumber: cabin.cabinNumber,
        bookingId: booking?._id || null,
        action: 'cabin_released',
        previousStatus: prevStatus,
        newStatus: 'available',
        studentName: booking?.studentName || null,
        mobileNumber: booking?.mobileNumber || null,
        details: booking
          ? `Cabin ${cabin.cabinNumber} released from ${prevStatus.replace('_', ' ')} (Student: ${booking.studentName}, ${booking.mobileNumber}).`
          : `Cabin ${cabin.cabinNumber} marked Available.`,
        performedBy: req.user?._id || null,
        performedByName: adminName,
        timestamp: now
      });

      if (booking) {
        const isCancelledHold = prevStatus === 'on_hold';
        await notifyStudentOnCabinEvent({
          booking,
          eventType: isCancelledHold ? 'cancelled' : 'released',
          title: isCancelledHold
            ? `Hold Request Cancelled: Cabin ${cabin.cabinNumber}`
            : `Cabin Released: ${cabin.cabinNumber}`,
          message: isCancelledHold
            ? `Your temporary hold request for Cabin ${cabin.cabinNumber} was cancelled by the admin.`
            : `Your booking for Cabin ${cabin.cabinNumber} has been marked available by the admin.`
        });
      }

      return res.status(200).json({
        success: true,
        message: `Cabin ${cabin.cabinNumber} is now Available.`
      });
    }

    // 3. Admin puts cabin On Hold OR directly Books it with student details
    if (action === 'hold' || action === 'book') {
      const { errors, data } = validateBookingPayload(req.body, { allowPastDate: true });
      if (errors.length > 0) {
        return res.status(400).json({
          success: false,
          message: errors[0],
          errors
        });
      }

      // If cabin previously had an active booking, close it cleanly as released
      if (cabin.currentBookingId) {
        await CabinBooking.findByIdAndUpdate(cabin.currentBookingId, {
          $set: {
            status: prevStatus === 'on_hold' ? 'cancelled' : 'released',
            releasedAt: now,
            updatedBy: req.user?._id || null
          }
        });
      }

      const isHold = action === 'hold';
      const holdExpiresAt = isHold ? new Date(now.getTime() + HOLD_DURATION_MS) : null;
      let renewalDate = addOneMonth(data.joiningDate);
      if (!isHold && customRenewalDate) {
        const parsedRenewal = new Date(customRenewalDate);
        if (!Number.isNaN(parsedRenewal.getTime())) {
          renewalDate = parsedRenewal;
        }
      }

      const booking = await CabinBooking.create({
        cabinId: cabin._id,
        cabinNumber: cabin.cabinNumber,
        studentName: data.studentName,
        mobileNumber: data.mobileNumber,
        planLabel: data.plan.label,
        planHours: data.plan.hours,
        monthlyFee: data.plan.monthlyFee,
        preferredShift: data.preferredShift !== 'All' ? data.preferredShift : cabin.shift || 'All',
        joiningDate: data.joiningDate,
        holdCreatedAt: isHold ? now : null,
        holdExpiresAt,
        confirmedAt: isHold ? null : now,
        nextRenewalDate: renewalDate,
        status: isHold ? 'on_hold' : 'booked',
        notes: data.notes,
        createdByAdmin: true,
        updatedBy: req.user?._id || null
      });

      cabin.status = isHold ? 'on_hold' : 'booked';
      cabin.holdCreatedAt = isHold ? now : null;
      cabin.holdExpiresAt = holdExpiresAt;
      cabin.currentBookingId = booking._id;
      await cabin.save();

      await CabinActivityLog.create({
        cabinId: cabin._id,
        cabinNumber: cabin.cabinNumber,
        bookingId: booking._id,
        action: isHold ? 'manual_override' : 'booking_confirmed',
        previousStatus: prevStatus,
        newStatus: cabin.status,
        studentName: booking.studentName,
        mobileNumber: booking.mobileNumber,
        details: isHold
          ? `Admin placed cabin ${cabin.cabinNumber} On Hold for ${booking.studentName} (${booking.mobileNumber}), ${booking.planLabel}.`
          : `Admin booked cabin ${cabin.cabinNumber} for ${booking.studentName} (${booking.mobileNumber}), ${booking.planLabel} (₹${booking.monthlyFee}/mo).`,
        performedBy: req.user?._id || null,
        performedByName: adminName,
        timestamp: now
      });

      if (!isHold) {
        await notifyStudentOnCabinEvent({
          booking,
          eventType: 'confirmed',
          title: `Seat Confirmed: Cabin ${cabin.cabinNumber}`,
          message: `Cabin ${cabin.cabinNumber} (${booking.planLabel} • ₹${booking.monthlyFee}/mo) is confirmed in your name. Next renewal: ${renewalDate.toISOString().split('T')[0]}.`
        });
      }

      return res.status(200).json({
        success: true,
        message: isHold
          ? `Cabin ${cabin.cabinNumber} placed On Hold for ${booking.studentName}.`
          : `Cabin ${cabin.cabinNumber} booked for ${booking.studentName}.`
      });
    }

    // 4. Restore / confirm an expired 24-hour hold (late caller override)
    if (action === 'restore_expired_hold') {
      if (!expiredBookingId || !mongoose.Types.ObjectId.isValid(expiredBookingId)) {
        return res.status(400).json({ success: false, message: 'Valid expired booking ID is required' });
      }
      if (cabin.status !== 'available') {
        return res.status(409).json({
          success: false,
          message: `Cabin ${cabin.cabinNumber} is currently ${cabin.status.replace('_', ' ')}. Select an available cabin or release it first.`
        });
      }

      const oldBooking = await CabinBooking.findById(expiredBookingId);
      if (!oldBooking) {
        return res.status(404).json({ success: false, message: 'Expired hold record not found' });
      }

      const desiredStatus = targetStatus === 'on_hold' ? 'on_hold' : 'booked';
      const isHold = desiredStatus === 'on_hold';
      const holdExpiresAt = isHold ? new Date(now.getTime() + HOLD_DURATION_MS) : null;
      const renewalDate = addOneMonth(oldBooking.joiningDate);

      const newBooking = await CabinBooking.create({
        cabinId: cabin._id,
        cabinNumber: cabin.cabinNumber,
        studentName: oldBooking.studentName,
        mobileNumber: oldBooking.mobileNumber,
        planLabel: oldBooking.planLabel,
        planHours: oldBooking.planHours,
        monthlyFee: oldBooking.monthlyFee,
        preferredShift: oldBooking.preferredShift,
        joiningDate: oldBooking.joiningDate,
        holdCreatedAt: isHold ? now : oldBooking.holdCreatedAt,
        holdExpiresAt,
        confirmedAt: isHold ? null : now,
        nextRenewalDate: renewalDate,
        status: desiredStatus,
        notes: oldBooking.notes
          ? `${oldBooking.notes} | Restored after 24h expiry`
          : 'Restored by admin after 24h hold expiry',
        createdByAdmin: true,
        updatedBy: req.user?._id || null
      });

      // Mark original expired record as superseded/released so it doesn't stay in recovery queue
      oldBooking.status = 'cancelled';
      oldBooking.notes = `${oldBooking.notes ? oldBooking.notes + ' | ' : ''}Restored to ${cabin.cabinNumber}`;
      await oldBooking.save();

      cabin.status = desiredStatus;
      cabin.holdCreatedAt = isHold ? now : null;
      cabin.holdExpiresAt = holdExpiresAt;
      cabin.currentBookingId = newBooking._id;
      await cabin.save();

      await CabinActivityLog.create({
        cabinId: cabin._id,
        cabinNumber: cabin.cabinNumber,
        bookingId: newBooking._id,
        action: 'manual_override',
        previousStatus: 'available',
        newStatus: desiredStatus,
        studentName: newBooking.studentName,
        mobileNumber: newBooking.mobileNumber,
        details: `Manual override: restored expired hold for ${newBooking.studentName} (${newBooking.mobileNumber}) onto cabin ${cabin.cabinNumber} as ${desiredStatus.replace('_', ' ')}.`,
        performedBy: req.user?._id || null,
        performedByName: adminName,
        timestamp: now
      });

      if (desiredStatus === 'booked') {
        await notifyStudentOnCabinEvent({
          booking: newBooking,
          eventType: 'confirmed',
          title: `Seat Confirmed: Cabin ${cabin.cabinNumber}`,
          message: `Your Cabin ${cabin.cabinNumber} booking (${newBooking.planLabel} • ₹${newBooking.monthlyFee}/mo) has been confirmed by the admin.`
        });
      }

      return res.status(200).json({
        success: true,
        message: `Restored ${newBooking.studentName}'s booking onto cabin ${cabin.cabinNumber}.`
      });
    }

    return res.status(400).json({
      success: false,
      message: 'Unsupported status action'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Edit student details, dates, plan, and notes on a booking
// @route   PUT /api/cabins/admin/bookings/:bookingId
// @access  Private/Admin
const updateBookingDetails = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
      return res.status(400).json({ success: false, message: 'Invalid booking ID' });
    }

    const booking = await CabinBooking.findById(bookingId);
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking record not found' });
    }

    const { errors, data } = validateBookingPayload(
      {
        studentName: req.body.studentName ?? booking.studentName,
        mobileNumber: req.body.mobileNumber ?? booking.mobileNumber,
        planLabel: req.body.planLabel ?? booking.planLabel,
        joiningDate: req.body.joiningDate ?? booking.joiningDate,
        preferredShift: req.body.preferredShift ?? booking.preferredShift,
        notes: req.body.notes ?? booking.notes
      },
      { allowPastDate: true }
    );

    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: errors[0],
        errors
      });
    }

    let nextRenewalDate = booking.nextRenewalDate;
    if (req.body.nextRenewalDate) {
      const parsedRenewal = new Date(req.body.nextRenewalDate);
      if (Number.isNaN(parsedRenewal.getTime())) {
        return res.status(400).json({ success: false, message: 'Invalid next renewal date' });
      }
      nextRenewalDate = new Date(`${parsedRenewal.toISOString().split('T')[0]}T00:00:00.000Z`);
    }

    booking.studentName = data.studentName;
    booking.mobileNumber = data.mobileNumber;
    booking.planLabel = data.plan.label;
    booking.planHours = data.plan.hours;
    booking.monthlyFee = data.plan.monthlyFee;
    booking.preferredShift = data.preferredShift;
    booking.joiningDate = data.joiningDate;
    booking.nextRenewalDate = nextRenewalDate;
    booking.notes = data.notes;
    booking.updatedBy = req.user?._id || null;

    await booking.save();

    await CabinActivityLog.create({
      cabinId: booking.cabinId,
      cabinNumber: booking.cabinNumber,
      bookingId: booking._id,
      action: 'details_updated',
      previousStatus: booking.status,
      newStatus: booking.status,
      studentName: booking.studentName,
      mobileNumber: booking.mobileNumber,
      details: `Updated student/booking details for ${booking.studentName} (${booking.mobileNumber}), Plan: ${booking.planLabel} (₹${booking.monthlyFee}/mo), Renewal: ${nextRenewalDate ? nextRenewalDate.toISOString().split('T')[0] : 'N/A'}.`,
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin'
    });

    res.status(200).json({
      success: true,
      message: 'Booking details updated successfully',
      booking
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Renew a booked cabin's monthly plan and record renewal history
// @route   POST /api/cabins/admin/bookings/:bookingId/renew
// @access  Private/Admin
const renewBooking = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
      return res.status(400).json({ success: false, message: 'Invalid booking ID' });
    }

    const booking = await CabinBooking.findById(bookingId);
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking record not found' });
    }

    if (booking.status !== 'booked') {
      return res.status(400).json({
        success: false,
        message: 'Only confirmed (Booked) cabin records can be renewed.'
      });
    }

    const planLabel = req.body.planLabel && CABIN_PLAN_MAP[req.body.planLabel]
      ? req.body.planLabel
      : booking.planLabel;
    const plan = CABIN_PLAN_MAP[planLabel];

    const amountPaid = req.body.amountPaid !== undefined && req.body.amountPaid !== ''
      ? Number(req.body.amountPaid)
      : plan.monthlyFee;

    if (Number.isNaN(amountPaid) || amountPaid < 0) {
      return res.status(400).json({ success: false, message: 'Amount paid must be a valid non-negative number' });
    }

    const previousRenewalDate = booking.nextRenewalDate;
    let newRenewalDate;

    if (req.body.newRenewalDate) {
      const parsed = new Date(req.body.newRenewalDate);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ success: false, message: 'Invalid new renewal date' });
      }
      newRenewalDate = new Date(`${parsed.toISOString().split('T')[0]}T00:00:00.000Z`);
    } else {
      const now = new Date();
      const base = previousRenewalDate && previousRenewalDate > now ? previousRenewalDate : now;
      newRenewalDate = addOneMonth(base);
    }

    const paymentMethod = typeof req.body.paymentMethod === 'string' && req.body.paymentMethod.trim()
      ? req.body.paymentMethod.trim()
      : 'Cash / Offline';
    const remarks = typeof req.body.remarks === 'string' ? req.body.remarks.trim().slice(0, 300) : '';

    const renewalRecord = await CabinRenewal.create({
      bookingId: booking._id,
      cabinId: booking.cabinId,
      cabinNumber: booking.cabinNumber,
      studentName: booking.studentName,
      mobileNumber: booking.mobileNumber,
      planLabel: plan.label,
      amountPaid,
      previousRenewalDate,
      newRenewalDate,
      paymentMethod,
      remarks,
      renewedBy: req.user?._id || null
    });

    booking.planLabel = plan.label;
    booking.planHours = plan.hours;
    booking.monthlyFee = plan.monthlyFee;
    booking.nextRenewalDate = newRenewalDate;
    booking.studentDismissed = false;
    booking.updatedBy = req.user?._id || null;
    await booking.save();

    await CabinActivityLog.create({
      cabinId: booking.cabinId,
      cabinNumber: booking.cabinNumber,
      bookingId: booking._id,
      action: 'renewed',
      previousStatus: 'booked',
      newStatus: 'booked',
      studentName: booking.studentName,
      mobileNumber: booking.mobileNumber,
      details: `Renewed cabin ${booking.cabinNumber} for ${booking.studentName} (${booking.mobileNumber}) — ${plan.label}, ₹${amountPaid} (${paymentMethod}). Next renewal: ${newRenewalDate.toISOString().split('T')[0]}.`,
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin'
    });

    await notifyStudentOnCabinEvent({
      booking,
      eventType: 'renewed',
      title: `Plan Renewed: Cabin ${booking.cabinNumber}`,
      message: `Your Cabin ${booking.cabinNumber} monthly plan (${plan.label}, ₹${amountPaid}) has been renewed until ${newRenewalDate.toISOString().split('T')[0]}.`
    });

    res.status(200).json({
      success: true,
      message: `Renewal recorded for ${booking.studentName}. Next renewal date: ${newRenewalDate.toISOString().split('T')[0]}`,
      booking,
      renewal: renewalRecord
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get booking/activity logs for admin
// @route   GET /api/cabins/admin/logs
// @access  Private/Admin
const getActivityLogs = async (req, res, next) => {
  try {
    const { cabinNumber, action, limit = 200 } = req.query;
    const query = {};

    if (cabinNumber && cabinNumber.trim()) {
      query.cabinNumber = { $regex: cabinNumber.trim(), $options: 'i' };
    }
    if (action && action !== 'all') {
      query.action = action;
    }

    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 500);
    const logs = await CabinActivityLog.find(query)
      .sort({ timestamp: -1 })
      .limit(parsedLimit)
      .lean();

    res.status(200).json({
      success: true,
      count: logs.length,
      logs
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get cabin hold notifications for the logged-in admin
// @route   GET /api/cabins/admin/notifications
// @access  Private/Admin
const getAdminNotifications = async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ userId: req.user._id, type: 'cabin_hold' })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean(),
      Notification.countDocuments({
        userId: req.user._id,
        type: 'cabin_hold',
        read: false
      })
    ]);

    res.status(200).json({
      success: true,
      unreadCount,
      notifications
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Mark a cabin notification as read
// @route   PATCH /api/cabins/admin/notifications/:id/read
// @access  Private/Admin
const markCabinNotificationRead = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid notification ID' });
    }

    const notification = await Notification.findOneAndUpdate(
      { _id: id, userId: req.user._id },
      { $set: { read: true, readAt: new Date() } },
      { new: true }
    );

    if (!notification) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }

    res.status(200).json({
      success: true,
      notification
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Mark all cabin notifications as read for the logged-in admin
// @route   PATCH /api/cabins/admin/notifications/read-all
// @access  Private/Admin
const markAllCabinNotificationsRead = async (req, res, next) => {
  try {
    await Notification.updateMany(
      { userId: req.user._id, type: 'cabin_hold', read: false },
      { $set: { read: true, readAt: new Date() } }
    );

    res.status(200).json({
      success: true,
      message: 'All notifications marked as read'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Check live status for public tracked holds using secret trackingToken
// @route   POST /api/cabins/my-status
// @access  Public (token-verified per booking)
const checkTrackedHolds = async (req, res, next) => {
  try {
    await expireOverdueHolds();

    const holds = Array.isArray(req.body?.holds) ? req.body.holds.slice(0, 10) : [];
    const validPairs = holds.filter(
      (h) =>
        h &&
        mongoose.Types.ObjectId.isValid(h.bookingId) &&
        typeof h.trackingToken === 'string' &&
        h.trackingToken.length >= 16
    );

    if (validPairs.length === 0) {
      return res.status(200).json({ success: true, bookings: [] });
    }

    const ids = validPairs.map((h) => h.bookingId);
    const records = await CabinBooking.find({ _id: { $in: ids } })
      .select('+trackingToken')
      .lean();

    const tokenById = new Map(validPairs.map((h) => [String(h.bookingId), h.trackingToken]));
    const verified = [];

    for (const rec of records) {
      const expectedToken = rec.trackingToken;
      const providedToken = tokenById.get(String(rec._id));
      if (!expectedToken || !providedToken) continue;

      const bufA = Buffer.from(expectedToken, 'utf8');
      const bufB = Buffer.from(providedToken, 'utf8');
      if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
        continue;
      }

      verified.push({
        bookingId: rec._id,
        cabinId: rec.cabinId,
        cabinNumber: rec.cabinNumber,
        studentName: rec.studentName,
        planLabel: rec.planLabel,
        monthlyFee: rec.monthlyFee,
        preferredShift: rec.preferredShift,
        joiningDate: rec.joiningDate,
        holdCreatedAt: rec.holdCreatedAt,
        holdExpiresAt: rec.holdExpiresAt,
        confirmedAt: rec.confirmedAt,
        nextRenewalDate: rec.nextRenewalDate,
        releasedAt: rec.releasedAt,
        status: rec.status
      });
    }

    res.status(200).json({
      success: true,
      bookings: verified
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get active/recent cabin bookings for logged-in student
// @route   GET /api/cabins/student/my-bookings
// @access  Private/Student
const getStudentMyBookings = async (req, res, next) => {
  try {
    await expireOverdueHolds();

    const orConditions = [{ studentUserId: req.user._id }];
    if (req.user.phone) {
      orConditions.push({ mobileNumber: String(req.user.phone).trim() });
    }

    const bookings = await CabinBooking.find({
      $or: orConditions,
      studentDismissed: { $ne: true }
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .select(
        '_id cabinId cabinNumber studentName planLabel monthlyFee preferredShift joiningDate holdCreatedAt holdExpiresAt confirmedAt nextRenewalDate releasedAt status'
      )
      .lean();

    res.status(200).json({
      success: true,
      bookings
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Dismiss a cabin status banner permanently for the logged-in student
// @route   PATCH /api/cabins/student/my-bookings/:bookingId/dismiss
// @access  Private/Student
const dismissStudentBooking = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
      return res.status(400).json({ success: false, message: 'Invalid booking ID' });
    }

    const orConditions = [{ studentUserId: req.user._id }];
    if (req.user.phone) {
      orConditions.push({ mobileNumber: String(req.user.phone).trim() });
    }

    const updated = await CabinBooking.findOneAndUpdate(
      { _id: bookingId, $or: orConditions },
      { $set: { studentDismissed: true } },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Booking record not found' });
    }

    res.status(200).json({
      success: true,
      message: 'Status banner dismissed'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get cabin status notifications for logged-in student
// @route   GET /api/cabins/student/notifications
// @access  Private/Student
const getStudentNotifications = async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ userId: req.user._id, type: 'cabin_status' })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean(),
      Notification.countDocuments({
        userId: req.user._id,
        type: 'cabin_status',
        read: false
      })
    ]);

    res.status(200).json({
      success: true,
      unreadCount,
      notifications
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Mark a student cabin notification as read
// @route   PATCH /api/cabins/student/notifications/:id/read
// @access  Private/Student
const markStudentNotificationRead = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid notification ID' });
    }

    const notification = await Notification.findOneAndUpdate(
      { _id: id, userId: req.user._id, type: 'cabin_status' },
      { $set: { read: true, readAt: new Date() } },
      { new: true }
    );

    if (!notification) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }

    res.status(200).json({
      success: true,
      notification
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Mark all student cabin notifications as read
// @route   PATCH /api/cabins/student/notifications/read-all
// @access  Private/Student
const markAllStudentNotificationsRead = async (req, res, next) => {
  try {
    await Notification.updateMany(
      { userId: req.user._id, type: 'cabin_status', read: false },
      { $set: { read: true, readAt: new Date() } }
    );

    res.status(200).json({
      success: true,
      message: 'All notifications marked as read'
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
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
};
