import { Schema, model } from "mongoose";

interface IContact {
    name: string;
    phone: string;
    bio: string;
    category: string;
    telegramId?: number;
    photo?: string;
}

const contactSchema = new Schema<IContact>({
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

export default model<IContact>("Contact", contactSchema);
