using Studio.Web;
using Xunit;

namespace Studio.Engine.Tests;

public sealed class PublisherTests
{
    [Fact]
    public void Only_a_single_public_application_id_can_enable_both_publisher_sign_in_modes()
    {
        var folder = Directory.CreateTempSubdirectory("studio-");
        try
        {
            var path = Path.Combine(folder.FullName, "Studio.Desktop.clientid");
            var app = Guid.NewGuid();
            Assert.Equal(Guid.Empty, Program.ReadPublisherId(folder.FullName));
            foreach (var invalid in new[] { "", Guid.Empty.ToString(), app.ToString("N"), "ClientId=" + app,
                app + ";Password=test", app + "\n" + app, "\n" + app, app + "\r\n\r\n",
                app + "\t", new string('x', 1024) })
            {
                File.WriteAllText(path, invalid);
                Assert.Equal(Guid.Empty, Program.ReadPublisherId(folder.FullName));
            }
            File.WriteAllText(path, app + "\r\n");
            Assert.Equal(app, Program.ReadPublisherId(folder.FullName));
        }
        finally { folder.Delete(true); }
    }
}
