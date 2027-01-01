# Follow the public record

1. **Share the right identity.** Home and release notes identify their canonical apex URLs. The home social cards use the authored line, descriptive alternative text and the 1200 × 630 image at `/assets/og-image.png`. Both pages have icons and `/favicon.ico` remains available.
2. **Recognize the same person across sites.** Home links machine readers to `/llms.txt`. Its Person, WebSite and Misty Step Organization JSON-LD agrees with the public contact, studio, research, Overmind and GitHub identities. The text guide also points to Manaburn, Spellbook, the source and crawl files.
3. **Find every page.** `/robots.txt` permits the text guide and points to `/sitemap.xml`, which lists home and changelog, and to `/writing/sitemap.xml`, which lists the published pieces.
4. **See what shipped.** `/changelog` lists what changed since January 2025 in plain sentences, with the deployed version and its linked source revision at the end. It works without a browser GitHub request and shares the writing pages' navigation and footer.
5. **Check the release directly.** GET `/api/health` returns uncached JSON with only ok, service (vanity), status, release (dev if unbound) and version, independently of asset storage.
