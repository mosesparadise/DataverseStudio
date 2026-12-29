FROM node:24-bookworm-slim AS client
WORKDIR /ui
COPY hosted/client/package.json hosted/client/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY hosted/client/tsconfig.json hosted/client/vite.config.ts hosted/client/index.html ./
COPY hosted/client/src/ ./src/
RUN npm run build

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
COPY --from=client /ui/dist/ ./wwwroot/
ENV ASPNETCORE_URLS=http://+:8080 DOTNET_EnableDiagnostics=0
USER 1654:1654
EXPOSE 8080
ENTRYPOINT ["dotnet", "Studio.Web.dll"]
