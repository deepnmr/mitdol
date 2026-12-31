// Generated from brand.json by scripts/brand.mjs. Do not edit.
export const BRAND: {
	readonly name: string;
	readonly command: string;
	readonly displayName: string;
	readonly productName: string;
	readonly configDir: string;
	readonly envPrefix: string;
	readonly packageName: string;
	readonly version: string;
	readonly levels: readonly string[];
	readonly services: {
		readonly "versionCheckUrl": string | null;
		readonly "shareViewerUrl": string | null;
		readonly "installScriptUrl": string | null;
		readonly "installerApiUrl": string | null;
		readonly "upstreamGateway": boolean;
	};
} = {
	"name": "mitdol",
	"command": "mitdol",
	"displayName": "mitdol",
	"productName": "mitdol",
	"configDir": ".mitdol",
	"envPrefix": "MITDOL",
	"packageName": "mitdol",
	"version": "2027.1.1-2",
	"levels": ["mitdol", "numaru", "rezong"],
	"services": {
		"versionCheckUrl": null,
		"shareViewerUrl": null,
		"installScriptUrl": null,
		"installerApiUrl": null,
		"upstreamGateway": false,
	},
} as const;

export const BRAND_BASE_VERSION: string = "1.11.0";
