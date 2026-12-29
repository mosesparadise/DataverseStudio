using Studio.Catalog;
using Studio.Web;

try
{
    var app = StudioHost.Configure(WebApplication.CreateBuilder(args));
    await app.RunAsync();
}
catch (CatalogConfigurationException failure)
{
    Console.Error.WriteLine(failure.Message);
    Environment.ExitCode = 1;
}
