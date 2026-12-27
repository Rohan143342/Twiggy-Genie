"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PATCH = PATCH;
const server_1 = require("next/server");
const _lib_1 = require("../_lib");
async function PATCH(request) {
    const response = await fetch(`${_lib_1.API_URL}/api/auth/profile`, {
        method: "PATCH",
        headers: await (0, _lib_1.bearerHeaders)(),
        body: await request.text()
    });
    return server_1.NextResponse.json(await response.json(), { status: response.status });
}
