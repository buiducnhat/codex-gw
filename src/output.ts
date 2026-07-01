// @ts-nocheck
export function printResult(value, json) {
	if (json) {
		process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
		return;
	}
	if (typeof value === "string") {
		process.stdout.write(`${value}\n`);
		return;
	}
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
export function fail(message, json, extra = {}) {
	if (json) {
		process.stdout.write(
			JSON.stringify({ ok: false, error: { message, ...extra } }, null, 2) +
				"\n",
		);
	} else {
		process.stderr.write(`Error: ${message}\n`);
	}
	process.exit(1);
}
