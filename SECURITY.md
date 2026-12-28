# Security

Report vulnerabilities privately to the maintainers. Do not open a public issue for credential leaks or RCE.

Cronhouse never stores secret values. TinyVault holds them. Agent prompts, transcripts, and reports must not include vault contents.

A run may write only under its run directory. Path checks reject `..` and absolute paths into `output/files/` and project assets.
