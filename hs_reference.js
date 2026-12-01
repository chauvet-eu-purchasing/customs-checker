/* customs-checker – known HS codes per item, confirmed by Chauvet. The checker warns when a document uses another code.
   To add one: put a new line  "ITEMCODE": "1234567890",  inside the braces (keep the comma), then upload this file to GitHub. */
(function (root) {
  var HS_REFERENCE = {
    "CS100076": "4202199090",          // Flight Case for MagicQ MQ50/MQ70 – confirmed on INV244443
    "OHDZOOM1530-2": "9002900000",     // 15-30deg Ovation HD Zoom Lens – confirmed on INV244443
    "PTH050401004267": "9002900000",   // gobo – corrected INV243925
    "OF75BARNDOORIP": "9405990090"     // Ovation 7.5" Barndoor IP – corrected packing list SH251306
  };
  if (typeof module !== "undefined" && module.exports) module.exports = HS_REFERENCE; else root.HS_REFERENCE = HS_REFERENCE;
})(typeof window !== "undefined" ? window : globalThis);
