// backend/models/CabinBooking.js
const mongoose = require('mongoose');
const { SHIFT_OPTIONS, CABIN_PLANS } = require('../constants/cabinPlans');

const cabinBookingSchema = new mongoose.Schema(
  {
    cabinId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LibraryCabin',
      required: true,
      index: true
    },
    cabinNumber: {
      type: String,
      required: true,
      trim: true
    },
    studentName: {
      type: String,
      required: [true, 'Student full name is required'],
      trim: true,
      minlength: [2, 'Student name must be at least 2 characters'],
      maxlength: [100, 'Student name cannot exceed 100 characters']
    },
    mobileNumber: {
      type: String,
      required: [true, 'Mobile number is required'],
      trim: true,
      match: [/^\d{10}$/, 'Mobile number must be exactly 10 digits']
    },
    planLabel: {
      type: String,
      required: [true, 'Monthly plan is required'],
      enum: CABIN_PLANS.map((p) => p.label)
    },
    planHours: {
      type: Number,
      required: true
    },
    monthlyFee: {
      type: Number,
      required: true,
      min: 0
    },
    preferredShift: {
      type: String,
      enum: SHIFT_OPTIONS,
      default: 'All'
    },
    joiningDate: {
      type: Date,
      required: [true, 'Joining date is required']
    },
    holdCreatedAt: {
      type: Date,
      default: null
    },
    holdExpiresAt: {
      type: Date,
      default: null,
      index: true
    },
    confirmedAt: {
      type: Date,
      default: null
    },
    nextRenewalDate: {
      type: Date,
      default: null,
      index: true
    },
    releasedAt: {
      type: Date,
      default: null
    },
    status: {
      type: String,
      enum: ['on_hold', 'booked', 'expired', 'released', 'cancelled'],
      default: 'on_hold',
      index: true
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [500, 'Notes cannot exceed 500 characters'],
      default: ''
    },
    createdByAdmin: {
      type: Boolean,
      default: false
    },
    studentUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    studentDismissed: {
      type: Boolean,
      default: false
    },
    trackingToken: {
      type: String,
      default: null,
      select: false
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true
  }
);

cabinBookingSchema.index({ status: 1, holdExpiresAt: 1 });
cabinBookingSchema.index({ cabinId: 1, createdAt: -1 });

module.exports = mongoose.model('CabinBooking', cabinBookingSchema);
