FROM node:22-slim AS ui-build
WORKDIR /src/frontend
COPY shared/component-catalog.json /src/shared/component-catalog.json
COPY shared/a2ui/ /src/shared/a2ui/
COPY shared/skills/ /src/shared/skills/
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:11.0 AS api-build
WORKDIR /src
COPY global.json ./
COPY shared/component-catalog.json ./shared/component-catalog.json
COPY core/DecGenUiLab.Core.csproj ./core/
COPY backend/DecGenUiLab.Api.csproj ./backend/
RUN dotnet restore backend/DecGenUiLab.Api.csproj
COPY shared/a2ui/ ./shared/a2ui/
COPY shared/skills/ ./shared/skills/
COPY core/ ./core/
COPY backend/ ./backend/
RUN dotnet publish backend/DecGenUiLab.Api.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:11.0 AS runtime
WORKDIR /app
RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin appuser
COPY --from=api-build /app/publish ./
COPY --from=ui-build /src/frontend/dist ./wwwroot
RUN chown -R 10001:10001 /app
USER 10001
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "DecGenUiLab.Api.dll"]
