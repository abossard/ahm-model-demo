FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /src

COPY global.json ./
COPY shared/component-catalog.json ./shared/component-catalog.json
COPY shared/skills/ ./shared/skills/
COPY core/DecGenUiLab.Core.csproj ./core/
COPY agent/DecGenUiLab.Agent.csproj ./agent/
RUN dotnet restore agent/DecGenUiLab.Agent.csproj

COPY shared/a2ui/ ./shared/a2ui/
COPY core/ ./core/
COPY agent/ ./agent/
RUN dotnet publish agent/DecGenUiLab.Agent.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:11.0 AS runtime
WORKDIR /app
RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin appuser
COPY --from=build /app/publish ./
RUN chown -R 10001:10001 /app
USER 10001
EXPOSE 8088
ENTRYPOINT ["dotnet", "DecGenUiLab.Agent.dll"]
