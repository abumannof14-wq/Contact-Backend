"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const mongoose_1 = require("mongoose");
const contactSchema = new mongoose_1.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100
    },
    phone: {
        type: String,
        required: true,
        trim: true,
        unique: true
    },
    bio: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ""
    },
    category: {
        type: String,
        required: true,
        trim: true,
        maxlength: 40,
        default: "Umumiy"
    },
    telegramId: {
        type: Number,
        min: 1
    },
    photo: {
        type: String,
        maxlength: 3400000
    }
}, { timestamps: true });
exports.default = (0, mongoose_1.model)("Contact", contactSchema);
