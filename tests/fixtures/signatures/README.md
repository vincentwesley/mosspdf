# Signed test PDFs

Made by `node scripts/make-signed.mjs` (needs the OpenSSL CLI) for Check signatures (D46). Committed so tests run without OpenSSL.

The people and organisation in the certificates are made up ("Ada Tester (made up)", "Ben Example (made up)", "MossPDF test corpus"). The keys were created in a temporary folder and deleted; only public certificates are inside the files. CC0.

- `signed-rsa.pdf`, `signed-ec.pdf`, `signed-pss.pdf`: one signature over the whole file (RSA PKCS#1 v1.5, ECDSA P-256, RSA-PSS; SHA-256).
- `signed-tampered.pdf`: `signed-rsa.pdf` with one letter of the title changed inside the signed bytes.
- `signed-then-edited.pdf`: `signed-rsa.pdf` plus an incremental update that draws more text.
- `signed-twice.pdf`: `signed-rsa.pdf` plus a second (ECDSA) signature in an incremental update.
- `signed-pss-mixed.pdf`: RSA-PSS with SHA-256 for the text and SHA-1 inside the padding (allowed, but WebCrypto can't check it).
- `signed-two-signers.pdf`: two people in one signature, which PDF doesn't allow.
- `signed-odd-name.pdf`: a name with characters that turn the reading direction round and can't be seen.
