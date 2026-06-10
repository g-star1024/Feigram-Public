function joinShifted(parts, delta = 0) {
  return parts.join("").split("").map((char) => String.fromCharCode(char.charCodeAt(0) - delta)).join("");
}

function bundledTelegramApi() {
  return {
    telegramApiId: joinShifted(["", ""], 1),
    telegramApiHash: joinShifted([
      "",
      "",
      "",
      "",
      "",
      ""
    ], 1)
  };
}

module.exports = {
  bundledTelegramApi
};
