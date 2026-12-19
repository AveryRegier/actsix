import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const siteDir = path.resolve(__dirname, '..', 'site')
const sitePrefix = siteDir + path.sep
const port = process.env.SITE_PORT || 8080

// MIME types for common file extensions
const mimeTypes = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
}

const server = http.createServer((req, res) => {
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/html' })
    res.end('<h1>400 Bad Request</h1>')
    return
  }

  if (pathname.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/html' })
    res.end('<h1>400 Bad Request</h1>')
    return
  }

  const requestedPath = pathname === '/' ? '/index.html' : pathname
  const filePath = path.resolve(siteDir, '.' + requestedPath)
  if (filePath !== siteDir && !filePath.startsWith(sitePrefix)) {
    res.writeHead(403, { 'Content-Type': 'text/html' })
    res.end('<h1>403 Forbidden</h1>')
    return
  }
  
  // Get file extension
  const ext = path.extname(filePath).toLowerCase()
  
  // Check if file exists
  fs.access(filePath, fs.constants.F_OK, (err) => {
    if (err) {
      // File not found, serve 404
      res.writeHead(404, { 'Content-Type': 'text/html' })
      res.end('<h1>404 Not Found</h1><p>The requested file was not found.</p>')
      return
    }
    
    // Read and serve file
    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/html' })
        res.end('<h1>500 Internal Server Error</h1>')
        return
      }
      
      // Set content type
      const contentType = mimeTypes[ext] || 'application/octet-stream'
      res.writeHead(200, { 'Content-Type': contentType })
      res.end(content)
    })
  })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`🌐 Site server running at http://localhost:${port}`)
  console.log(`📁 Serving files from: ${siteDir}`)
  console.log(`🔗 API server should be running at: http://localhost:3001`)
  console.log(`\nTo start both servers:`)
  console.log(`  Terminal 1: npm run start    (API server)`)
  console.log(`  Terminal 2: npm run site     (Site server)`)
})
