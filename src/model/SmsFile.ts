import { Schema, model } from "mongoose";

interface ISmsFile {
    token: string;
    filename: string;
    data: Buffer;
    expiresAt: Date;
}

const smsFileSchema = new Schema<ISmsFile>({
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

export default model<ISmsFile>("SmsFile", smsFileSchema);
