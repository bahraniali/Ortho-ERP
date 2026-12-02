// Holds the shell to docs/desktop/contract.md: the status JSON example of 4.5 must map onto ServerStatus with no
// member left over, so a renamed or added field in the contract fails here before it fails on a clinic's PC.
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace OrthoClinic.Desktop.Core.Tests;

public class ContractTests
{
    private static string Contract()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var file = Path.Combine(dir.FullName, "docs", "desktop", "contract.md");
            if (File.Exists(file)) return File.ReadAllText(file);
        }
        throw new FileNotFoundException("docs/desktop/contract.md not found above " + AppContext.BaseDirectory);
    }

    [Fact]
    public void The_status_example_maps_onto_the_model_exactly()
    {
        var section = Contract().Split("### 4.5", 2)[1];
        var json = Regex.Match(section, "```json\\s*(.*?)```", RegexOptions.Singleline).Groups[1].Value;
        var options = new JsonSerializerOptions { UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow };
        var status = JsonSerializer.Deserialize<ServerStatus>(json, options)!;
        Assert.Equal("ortho-clinic", status.Product);
        Assert.Equal("desktop", status.Edition);
        Assert.Equal("ok", status.Database.State);
        Assert.Equal("off", status.Sync.State);
        Assert.Null(status.Core.Reachable);
    }

    [Fact]
    public void The_settings_file_and_services_are_the_contract_names()
    {
        var contract = Contract();
        Assert.Contains("%LOCALAPPDATA%\\OrthoClinic\\shell.json", contract);
        Assert.Contains("{\"role\":\"server\"|\"client\",\"url\",\"fp\",\"server_id\"}", contract);
        Assert.Contains("`OrthoClinicDB`", contract);
        Assert.Contains("`OrthoClinicServer`", contract);
        Assert.Equal(["OrthoClinicDB", "OrthoClinicServer"], StatusReport.Services.Select(s => s.Name));
        Assert.Contains("_ortho-clinic._tcp", contract);
        Assert.Contains("orthoclinic://connect?url=", contract);
    }
}
