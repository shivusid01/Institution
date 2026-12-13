// backend/models/CabinRenewal.js
const mongoose = require('mongoose');
const { CABIN_PLANS } = require('../constants/cabinPlans');

const cabinRenewalSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CabinBooking',
      required: true,
      index: true
    },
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
      required: true,
      trim: true
    },
    mobileNumber: {
      type: String,
      required: true,
      trim: true
    },
    planLabel: {
      type: String,
      required: true,
      enum: CABIN_PLANS.map((p) => p.label)
    },
    amountPaid: {
      type: Number,
      required: true,
      min: 0
    },
    previousRenewalDate: {
      type: Date,
      default: null
    },
    newRenewalDate: {
      type: Date,
      required: true
    },
    renewedAt: {
      type: Date,
      default: Date.now
    },
    paymentMethod: {
      type: String,
      trim: true,
      default: 'Cash / Offline'
    },
    remarks: {
      type: String,
      trim: true,
      maxlength: 300,
      default: ''
    },
    renewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model('CabinRenewal', cabinRenewalSchema);
