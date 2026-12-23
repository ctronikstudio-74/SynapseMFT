using LDPDesktop.Domain;
using LDPDesktop.Models;
using LDPDesktop.Runtime;

var runtime = new NodeRuntime();
var nodes = new List<MftNode>
{
    new() { Id = "1", Name = "Node A", Role = "HEADQUARTERS" },
    new() { Id = "2", Name = "Node B", Role = "DMZ_GATEWAY" }
};
try
{
    await runtime.StartAll(nodes);
    await runtime.Put("1", "outbox/settlement.xml", "<settlement/>");
    var result = await runtime.Transfer("1", "2", "outbox/settlement.xml", "inbox/settlement.xml", "xfer-cs-1");
    var destHash = await runtime.Hash("2", "inbox/settlement.xml");
    var checksum = result.Split(' ', StringSplitOptions.RemoveEmptyEntries)[0];
    if (checksum != destHash) throw new Exception("checksum mismatch");

    var state = Templates.Apply("custom");
    Governance.Login(state, "admin", "0000");
    if (!Governance.Can(state, "transfer.create")) throw new Exception("admin rbac");
    if (state.Operators.Any(o => !string.IsNullOrEmpty(o.Pin) || string.IsNullOrEmpty(o.SecretHash)))
        throw new Exception("idp secrets not hashed");
    Governance.Login(state, "forense", "3333");
    Forensics.OpenCase(state, "Check case", "NETWORK", "network", "verification", "control");
    var clock = ForensicClock.Attest();
    state.Clock = clock;
    if (Assessment.Rows.Any(r => r.Status == "missing")) throw new Exception("assessment still missing");

    Console.WriteLine("C# LDP-1 MFT transfer OK " + destHash);
    Console.WriteLine("C# IdP hash OK · NTP " + clock.Status);
}
finally
{
    runtime.StopAll();
}
