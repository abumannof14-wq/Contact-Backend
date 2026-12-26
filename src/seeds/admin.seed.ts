import dns from "node:dns";
import mongoose from "mongoose";
import { config } from "../config/config";
import User from "../model/Users";

dns.setServers(["1.1.1.1", "8.8.8.8"]);

async function seedAdmins() {
    try {
        const mongoUri = config.mongoDB_url

        if (!mongoUri) {
            throw new Error("Mongo uri berilmagan")
        }

        await mongoose.connect(mongoUri)
        console.log("✅ MongoDB muvaffaqiyatli ulandi");

        await User.init()

        const admins = [
            {
                telegramId: 7024311436,
                name: "Adumannof",
                phone: "+998873904499",
                role: "admin" as const
            }
        ];

        let createdCount = 0;
        let updatedCount = 0;

        for (const admin of admins) {
            const result = await User.updateOne(
                { telegramId: admin.telegramId },
                { $set: admin },
                { upsert: true, runValidators: true }
            );

            if (result.upsertedCount > 0) {
                createdCount++;
            } else {
                updatedCount++;
            }
        }

        console.log(`✅ Admin seed yakunlandi: ${createdCount} ta yaratildi, ${updatedCount} ta yangilandi.`);

    } catch (error) {
        console.error('Admin yaratishda xatolik:', error instanceof Error ? error.message : error);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

seedAdmins()