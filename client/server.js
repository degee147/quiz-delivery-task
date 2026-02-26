const express = require('express');
const path = require('path');
const app = express();

app.use(express.static(path.join(__dirname)));

const PORT = process.env.CLIENT_PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🌐 Quiz Client served at http://localhost:${PORT}`);
  console.log(`   Open multiple tabs to simulate multi-client scenarios\n`);
});
