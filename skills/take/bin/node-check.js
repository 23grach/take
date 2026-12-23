if (Number(process.versions.node.split('.')[0]) < 24) {
  process.stderr.write(`✗ Take needs Node 24 or newer; this is Node ${process.versions.node}. Install the current LTS from https://nodejs.org, then run this again.\n`);
  process.exit(1);
}
