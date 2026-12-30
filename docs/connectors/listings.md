# Listings connector

Listing nodes need no setup: the listings connector reads the public APIs of the VS Code
Marketplace, Open VSX and the npm registry with no credentials, in the provider status Workflow
every 5 minutes. The comparison with GitHub releases needs the GitHub connector, and works for
public repositories only, since the App has no Contents permission. The listings tile on the System
page's Sources tab shows each listing's last read; a marketplace that's down keeps a listing's last
read and says why.

An npm listing's live version is the one its `latest` dist-tag names, and its versions are the
newest published, pre-releases left out. A package whose registry document is over 2 MiB is read
from its dist-tags instead: the listing then shows its live version without when it was published or
the versions before it.
