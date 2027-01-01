/* The editor's document. Everything in it is drawn by ink/write.js; the page stays blue until then. */
const PARTS = ["sync", "ink", "markdown", "media", "bare", "cover", "look", "grain", "face", "editor", "prosemirror"];      // fetched together, not one after another

export const writePage = ({ assets }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="theme-color" content="#1d39db">
<meta name="robots" content="noindex">
<title>Write</title>
<link rel="icon" href="/favicon.ico">
<link rel="preload" href="${assets}/fonts/tall.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${assets}/fonts/literata.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${assets}/ink.css">
<link rel="stylesheet" href="${assets}/cover.css">
<link rel="stylesheet" href="${assets}/write.css">
${PARTS.map(name => `<link rel="modulepreload" href="${assets}/${name}.js">`).join("\n")}
<script type="module" src="${assets}/write.js"></script>
</head>
<body>
<div id="app"><noscript><p>Writing needs JavaScript.</p></noscript></div>
<div class="say off" role="status"></div>
</body>
</html>
`;
