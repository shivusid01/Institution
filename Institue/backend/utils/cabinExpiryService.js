// backend/utils/cabinExpiryService.js
const LibraryCabin = require('../models/LibraryCabin');
const CabinBooking = require('../models/CabinBooking');
const CabinActivityLog = require('../models/CabinActivityLog');
const { notifyStudentOnCabinEvent } = require('./cabinNotificationHelper');

let isSweepRunning = false;

/**
 * Atomically releases any library cabins whose 24-hour hold has expired.
 * Safe to call concurrently from cron jobs, server startup, and request handlers.
 */
const expireOverdueHolds = async () => {
  if (isSweepRunning) {
    return { expiredCount: 0, skipped: true };
  }

  isSweepRunning = true;
  const now = new Date();
  let expiredCount = 0;

  try {
    const overdueCabins = await LibraryCabin.find({
      status: 'on_hold',
      holdExpiresAt: { $ne: null, $lte: now }
    }).lean();

    for (const candidate of overdueCabins) {
      // Atomic conditional update ensures we do not overwrite a concurrent confirm or release
      const updatedCabin = await LibraryCabin.findOneAndUpdate(
        {
          _id: candidate._id,
          status: 'on_hold',
          holdExpiresAt: { $ne: null, $lte: now }
        },
        {
          $set: {
            status: 'available',
            holdCreatedAt: null,
            holdExpiresAt: null,
            currentBookingId: null
          }
        },
        { new: false }
      );

      if (!updatedCabin) {
        continue;
      }

      expiredCount += 1;

      let booking = null;
      if (updatedCabin.currentBookingId) {
        booking = await CabinBooking.findOneAndUpdate(
          {
            _id: updatedCabin.currentBookingId,
            status: 'on_hold'
          },
          {
            $set: {
              status: 'expired',
              releasedAt: now
            }
          },
          { new: true }
        );
      }

      await CabinActivityLog.create({
        cabinId: updatedCabin._id,
        cabinNumber: updatedCabin.cabinNumber,
        bookingId: booking ? booking._id : updatedCabin.currentBookingId,
        action: 'hold_expired',
        previousStatus: 'on_hold',
        newStatus: 'available',
        studentName: booking ? booking.studentName : null,
        mobileNumber: booking ? booking.mobileNumber : null,
        details: booking
          ? `24-hour hold expired automatically for ${booking.studentName} (${booking.mobileNumber}). Cabin ${updatedCabin.cabinNumber} returned to Available.`
          : `24-hour hold expired automatically. Cabin ${updatedCabin.cabinNumber} returned to Available.`,
        performedByName: 'System (Auto-Expiry)',
        timestamp: now
      });

      if (booking) {
        await notifyStudentOnCabinEvent({
          booking,
          eventType: 'expired',
          title: `Hold Expired: Cabin ${updatedCabin.cabinNumber}`,
          message: `Your 24-hour temporary hold on Cabin ${updatedCabin.cabinNumber} has expired because it was not confirmed in time. Please submit a new request or contact admin.`
        });
      }
    }

    return { expiredCount, skipped: false };
  } catch (error) {
    console.error('❌ Error expiring overdue library cabin holds:', error);
    return { expiredCount, error: error.message };
  } finally {
    isSweepRunning = false;
  }
};

module.exports = { expireOverdueHolds };
