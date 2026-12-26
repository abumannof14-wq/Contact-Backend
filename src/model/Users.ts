import { Schema, model } from 'mongoose'

interface IUser {
    telegramId: number;
    name: string;
    phone: string;
    role: "user" | "admin";
}

const userSchema = new Schema<IUser>({
    telegramId: {
        type: Number,
        required: true,
        unique: true
    },
    name: {
        type: String,
        required: true,
        trim: true
    },
    phone: {
        type: String,
        required: true,
        trim: true,
        unique: true
    },
    role: {
        type: String,
        enum: ["user", "admin"],
        default: "user",
        required: true,
        trim: true
    }
}, { timestamps: true })

export default model<IUser>('User', userSchema)