// Calls one exported function of a core module in a process of its own, as the CLI's scripts run: node call.mjs <module>
// <name> '<JSON arguments>', the result as JSON.
const [, , module, name, args] = process.argv;
console.log(JSON.stringify(await (await import(module))[name](...JSON.parse(args))));
