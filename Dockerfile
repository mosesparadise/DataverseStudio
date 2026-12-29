FROM mcr.microsoft.com/dotnet/sdk:10.0-noble AS build
WORKDIR /src
COPY hosted/Directory.Build.props ./
COPY hosted/Studio.Catalog/Studio.Catalog.csproj hosted/Studio.Catalog/packages.lock.json ./Studio.Catalog/
COPY hosted/Studio.Web/Studio.Web.csproj hosted/Studio.Web/packages.lock.json ./Studio.Web/
RUN dotnet restore Studio.Web/Studio.Web.csproj --locked-mode
COPY hosted/Studio.Catalog/*.cs ./Studio.Catalog/
COPY hosted/Studio.Web/*.cs ./Studio.Web/
RUN dotnet publish Studio.Web/Studio.Web.csproj -c Release -o /out --no-restore -p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble
WORKDIR /app
COPY --from=build /out/ ./
ENV ASPNETCORE_URLS=http://+:8080 DOTNET_EnableDiagnostics=0
USER 1654:1654
EXPOSE 8080
ENTRYPOINT ["dotnet", "Studio.Web.dll"]
