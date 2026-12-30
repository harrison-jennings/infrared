# Listings connector

Listing nodes need no setup: the listings connector reads the marketplaces' public APIs with no
credentials, in the provider status Workflow every 5 minutes. The comparison with GitHub releases needs the GitHub connector, and
works for public repositories only, since the App has no Contents permission. The listings tile
on the System page's Sources tab shows each listing's last read; a marketplace that's down keeps a listing's last
read and says why.
