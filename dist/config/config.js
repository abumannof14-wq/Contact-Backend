"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.config = void 0;
require("dotenv/config");
exports.config = {
    port: process.env.PORT,
    webApp: process.env.WEB_APPLICATION,
    tgToken: process.env.TELEGRAM_TOKEN_BOT,
    mongoDB_url: process.env.MONGO_URL,
    eskizEmail: process.env.ESKIZ_EMAIL,
    eskizPassword: process.env.ESKIZ_PASSWORD,
    eskizFrom: process.env.ESKIZ_FROM || "4546",
    publicApiUrl: process.env.PUBLIC_API_URL
};
