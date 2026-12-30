# Removing infrared

`npx infrared teardown` deletes both Workers, the four Workflows, both databases and both status
namespaces, with all their data, after you type the Worker name. Then delete the two Access
applications (and the Previews one) in Zero Trust, then any policies you made only for them: under
**Access → Policies**, a policy no application uses shows 0 applications.

What teardown deletes, and what it checks first, is in
[the command's reference](../reference/cli.md#what-teardown-deletes).
