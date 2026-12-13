// backend/models/CabinActivityLog.js
const mongoose = require('mongoose');

const cabinActivityLogSchema = new mongoose.Schema(
  {
    cabinId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LibraryCabin',
      default: null,
      index: true
    },
    cabinNumber: {
      type: String,
      required: true,
      trim: true
    },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CabinBooking',
      default: null
    },
    action: {
      type: String,
      required: true,
      enum: [
        'cabin_created',
        'cabins_bulk_created',
        'cabin_deleted',
        'hold_requested',
        'hold_expired',
        'booking_confirmed',
        'cabin_released',
        'status_changed',
        'details_updated',
        'renewed',
        'manual_override'
      ],
      index: true
    },
    previousStatus: {
      type: String,
      default: null
    },
    newStatus: {
      type: String,
      default: null
    },
    studentName: {
      type: String,
      trim: true,
      default: null
    },
    mobileNumber: {
      type: String,
      trim: true,
      default: null
    },
    details: {
      type: String,
      required: true,
      trim: true
    },
    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    performedByName: {
      type: String,
      trim: true,
      default: 'System'
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true
    }
  },
  {
    timestamps: true
  }
);

cabinActivityLogSchema.index({ timestamp: -1 });

module.exports = mongoose.model('CabinActivityLog', cabinActivityLogSchema);
