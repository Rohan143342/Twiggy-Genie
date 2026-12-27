"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PATCH = PATCH;
const server_1 = require("next/server");
const _lib_1 = require("../../../_lib");
async function PATCH(request, context) {
    const rejected = (0, _lib_1.requireSession)(request);
    if (rejected)
        return rejected;
    const { dishId } = await context.params;
    const response = await fetch(`${_lib_1.API_URL}/api/cart/items/${encodeURIComponent(dishId)}`, {
        method: "PATCH",
        headers: await (0, _lib_1.bearerHeaders)(),
        body: await request.text()
    });
    return server_1.NextResponse.json(await response.json(), { status: response.status });
}
