"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_dns_1 = __importDefault(require("node:dns"));
const mongoose_1 = __importDefault(require("mongoose"));
const config_1 = require("../config/config");
const Users_1 = __importDefault(require("../model/Users"));
node_dns_1.default.setServers(["1.1.1.1", "8.8.8.8"]);
async function seedAdmins() {
    try {
        const mongoUri = config_1.config.mongoDB_url;
        if (!mongoUri) {
            throw new Error("Mongo uri berilmagan");
        }
        await mongoose_1.default.connect(mongoUri);
        console.log("✅ MongoDB muvaffaqiyatli ulandi");
        await Users_1.default.init();
        const admins = [
            {
                telegramId: 7024311436,
                name: "Adumannof",
                phone: "+998873904499",
                role: "admin"
            }
        ];
        let createdCount = 0;
        let updatedCount = 0;
        for (const admin of admins) {
            const result = await Users_1.default.updateOne({ telegramId: admin.telegramId }, { $set: admin }, { upsert: true, runValidators: true });
            if (result.upsertedCount > 0) {
                createdCount++;
            }
            else {
                updatedCount++;
            }
        }
        console.log(`✅ Admin seed yakunlandi: ${createdCount} ta yaratildi, ${updatedCount} ta yangilandi.`);
    }
    catch (error) {
        console.error('Admin yaratishda xatolik:', error instanceof Error ? error.message : error);
        process.exitCode = 1;
    }
    finally {
        await mongoose_1.default.disconnect();
    }
}
seedAdmins();
