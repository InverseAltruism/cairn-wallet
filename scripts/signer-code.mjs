/** Whether an input of a bundle (esbuild's metafile) is the signer's code: the vendored csd-slh bundle, or the packages it
 *  is made from. No page of the wallet, the extension's (build.mjs) or the phone's (build-phone.mjs), may hold it. */
export const isSignerCode = (input) => input === "src/vendor/csd-slh.js" || /(^|\/)node_modules\/(@inversealtruism\/csd-slh|@noble\/post-quantum)\//.test(input);
