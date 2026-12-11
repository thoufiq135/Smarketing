import { useState } from 'react'
import { BrowserRouter,Routes,Route } from 'react-router-dom'
import './App.css'
import CreateCampaign from './CreateCampaign'
function App() {
  const [count, setCount] = useState(0)

  return (
<BrowserRouter>
<Routes>
<Route path='/createCampaign' element={<CreateCampaign/>}/>
</Routes>
</BrowserRouter>
  )
}

export default App
