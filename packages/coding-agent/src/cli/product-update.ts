import { BRAND } from "../brand.generated.ts";
import { productFace } from "../layers/product.ts";

/** A launcher must not fall back to updating the engine when its product has no release check. */
export function productUpdateRestriction(): string | undefined {
	if (productFace() && !BRAND.services.versionCheckUrl) {
		return "This product is not updated by this command. See the product instructions.";
	}
	return undefined;
}
