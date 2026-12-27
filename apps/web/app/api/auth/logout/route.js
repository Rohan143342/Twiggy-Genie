"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.POST = POST;
const server_1 = require("next/server");
async function POST() {
    const response = server_1.NextResponse.json({ authenticated: false });
    response.cookies.set("twiggy_session", "", { httpOnly: true, sameSite: "strict", path: "/", maxAge: 0 });
    return response;
}
