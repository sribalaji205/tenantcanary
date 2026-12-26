# Security

## Reporting a problem

Please report vulnerabilities privately through "Report a vulnerability" on the repository's Security tab, not in a
public issue.

A case where the library reports `PASS` although it could not have seen a leak counts as a vulnerability.

## Things to know

- **The lab is vulnerable on purpose.** It listens on 127.0.0.1 only and is never part of the published package. Do not
  deploy it.
- **The library sends nothing anywhere.** It makes no network requests of its own and collects no telemetry.
- **Reports are meant to be safe to log.** The library never adds file contents to them. Your own output names, reasons
  and error messages are included, shortened to 500 characters. URL query strings, URL passwords, authorization values
  and canaries are removed from them. Keep other secrets and file contents out of them.
- **A `PASS` is limited** to one feature and two test tenants. It does not certify an application.
