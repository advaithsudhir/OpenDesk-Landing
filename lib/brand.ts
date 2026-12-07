// The OpenDesk logo for emails (public/brand/). Email clients need a full
// address and a PNG; the file is served from the live site.
export const EMAIL_LOGO_URL = "https://getopendesk.com/brand/opendesk-logo-917x200.png";
/** 917 × 200 shown at 180 px wide. */
export const EMAIL_LOGO_WIDTH = 180;
export const EMAIL_LOGO_HEIGHT = Math.round((180 * 200) / 917);

/** The logo as an <img> for an HTML email. */
export const emailLogoImg = (extraStyle = "") =>
  `<img src="${EMAIL_LOGO_URL}" width="${EMAIL_LOGO_WIDTH}" height="${EMAIL_LOGO_HEIGHT}" alt="OpenDesk" style="display:block;border:0;outline:none;text-decoration:none;height:auto;${extraStyle}">`;
