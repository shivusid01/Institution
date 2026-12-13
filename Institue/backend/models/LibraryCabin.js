// backend/models/LibraryCabin.js
const mongoose = require('mongoose');
const { SHIFT_OPTIONS, normalizeCabinLabel } = require('../constants/cabinPlans');

const libraryCabinSchema = new mongoose.Schema(
  {
    cabinNumber: {
      type: String,
      required: [true, 'Cabin label/number is required'],
      trim: true,
      maxlength: [30, 'Cabin label cannot exceed 30 characters']
    },
    labelNormalized: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true
    },
    status: {
      type: String,
      enum: ['available', 'on_hold', 'booked'],
      default: 'available',
      index: true
    },
    shift: {
      type: String,
      enum: SHIFT_OPTIONS,
      default: 'All'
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
    currentBookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CabinBooking',
      default: null
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true
  }
);

libraryCabinSchema.pre('validate', function (next) {
  if (this.cabinNumber) {
    this.cabinNumber = this.cabinNumber.trim().replace(/\s+/g, ' ');
    this.labelNormalized = normalizeCabinLabel(this.cabinNumber);
  }
  next();
});

libraryCabinSchema.index({ status: 1, holdExpiresAt: 1 });

module.exports = mongoose.model('LibraryCabin', libraryCabinSchema);
