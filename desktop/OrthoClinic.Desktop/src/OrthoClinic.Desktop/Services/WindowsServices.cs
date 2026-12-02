// Reads the state of the clinic server's Windows services (contract 13.1: OrthoClinicDB, OrthoClinicServer).
// Read-only: the shell runs as the signed-in user and never starts, stops or reconfigures a service.
using System.ServiceProcess;
using OrthoClinic.Desktop.Core;

namespace OrthoClinic.Desktop.Services;

/// <summary>Service states for the status page.</summary>
internal static class WindowsServices
{
    /// <summary>The state of the service <paramref name="name"/>; <see cref="ServiceState.Missing"/> when it is not installed.</summary>
    public static ServiceState Query(string name)
    {
        try
        {
            using var service = new ServiceController(name);
            return service.Status switch
            {
                ServiceControllerStatus.Running => ServiceState.Running,
                ServiceControllerStatus.Stopped => ServiceState.Stopped,
                _ => ServiceState.Pending,
            };
        }
        catch (InvalidOperationException)
        {
            return ServiceState.Missing;
        }
    }

    /// <summary>Both clinic services by name.</summary>
    public static IReadOnlyDictionary<string, ServiceState> QueryClinicServices() =>
        StatusReport.Services.ToDictionary(s => s.Name, s => Query(s.Name));
}
