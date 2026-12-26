"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const mongoose_1 = require("mongoose");
const smsFileSchema = new mongoose_1.Schema({
    token: {
        type: String,
        required: true,
        unique: true,
    },
    filename: {
        type: String,
        required: true,
        maxlength: 180,
    },
    data: {
        type: Buffer,
        required: true,
    },
    expiresAt: {
        type: Date,
        required: true,
    },
}, { timestamps: true });
smsFileSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
exports.default = (0, mongoose_1.model)("SmsFile", smsFileSchema);
