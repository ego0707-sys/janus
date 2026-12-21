"use strict";

// Reviewed 2026-12-21 against https://developers.openai.com/api/docs/supported-countries
// ISO 3166-1 alpha-2 mapping: https://unstats.un.org/unsd/methodology/m49/overview/
// NR and TW cross-check: https://guidance.submit-learner-data.service.gov.uk/26-27/ilr/entity/LearningDeliveryHE/field/PERMADDCOUNTRY
// 208 listed, 207 allowed. Ukraine has regional exceptions that a country code
// cannot resolve. Territories must be listed independently of their parent.
const countries = new Set(`
AD AE AF AG AL AM AO AR AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BR BS BT BW BZ
CA CD CF CG CH CI CL CM CO CR CV CY CZ
DE DJ DK DM DO DZ
EC EE EG ER ES ET
FI FJ FM FO FR
GA GB GD GE GF GH GL GM GN GP GQ GR GT GW GY
HN HR HT HU
ID IE IL IN IQ IS IT
JM JO JP
KE KG KH KI KM KN KR KW KY KZ
LA LB LC LI LK LR LS LT LU LV LY
MA MC MD ME MF MG MH MK ML MM MN MQ MR MT MU MV MW MX MY MZ
NA NC NE NG NI NL NO NP NR NZ
OM
PA PE PF PG PH PK PL PM PS PT PW PY
QA
RE RO RS RW
SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SZ
TD TF TG TH TJ TL TM TN TO TR TT TV TW TZ
UG US UY UZ
VA VC VN VU
WF WS
YE YT
ZA ZM ZW
`.trim().split(/\s+/));

// Only a country-level check. The caller must establish location independently.
function isSupportedCountry(code) {
  return typeof code === "string" && /^[A-Za-z]{2}$/.test(code) && countries.has(code.toUpperCase());
}

module.exports = {isSupportedCountry};
